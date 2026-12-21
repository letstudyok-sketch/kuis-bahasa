// Kuis Tenses Web — server game + admin soal + generator AI
// Jalankan: node server.mjs   lalu buka http://localhost:3000
// Admin:    http://localhost:3000/admin  (password: env ADMIN_PASSWORD, bawaan "admin123")
// AI: isi salah satu env GEMINI_API_KEY atau OPENAI_API_KEY untuk soal otomatis.
//     Tanpa API key, generator memakai template bawaan (tetap jalan offline).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DATA_FILE = process.env.VERCEL ? '/tmp/soal.json' : path.join(__dirname, 'data', 'soal.json');
const KEYS_FILE = process.env.VERCEL ? '/tmp/keys.json' : path.join(__dirname, 'data', 'keys.json');
// Database permanen (Neon Postgres gratis via Vercel) bila DATABASE_URL ada;
// tanpa itu, simpan ke file lokal seperti sebelumnya.
const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const cache = { soal:null, users:null, adminpass:null, apikeys:null, konten:null, galeri:null, skor:null, susunInggris:null, admins:null };
async function dbQuery(query, params=[]){
  const host = new URL(DB_URL).host;
  const r = await fetch(`https://${host}/sql`, { method:'POST',
    headers:{'Content-Type':'application/json','Neon-Connection-String':DB_URL},
    body: JSON.stringify({query, params}) });
  if(!r.ok) throw new Error('db '+r.status);
  return r.json();
}
async function dbSet(k,v){ if(!DB_URL) return;
  try{ await dbQuery('INSERT INTO kv(k,v) VALUES($1,$2::jsonb) ON CONFLICT(k) DO UPDATE SET v=$2::jsonb',
    [k, JSON.stringify(v)]); }catch(e){ console.log('⚠️ simpan db gagal',k,e.message); } }
let initDone=null;
function ensureInit(){
  if(initDone) return initDone;
  initDone=(async()=>{
    if(DB_URL){
      try{
        await dbQuery('CREATE TABLE IF NOT EXISTS kv(k text PRIMARY KEY, v jsonb)');
        const {rows}=await dbQuery('SELECT k,v FROM kv');
        for(const r of rows) if(r.k in cache) cache[r.k]=r.v;
        console.log('🗄️  Database Neon terhubung.');
      }catch(e){ console.log('⚠️  Database gagal, pakai file lokal:',e.message); }
    }
    if(!cache.soal) cache.soal=loadDataFile();
    const key=q=>q.tense+'|'+q.question;
    const have=new Set(cache.soal.map(key));
    const added=SEED.filter(q=>!have.has(key(q)));
    if(added.length){ cache.soal=[...cache.soal,...added]; saveData(cache.soal); }
    questions=cache.soal;
    if(!cache.users) cache.users=loadUsersFile();
    if(!cache.apikeys) cache.apikeys=loadKeysFile();
  })();
  return initDone;
}
function loadKeysFile(){ try{return JSON.parse(fs.readFileSync(KEYS_FILE,'utf8'));}catch{return{};} }
function loadKeys(){ return cache.apikeys || loadKeysFile(); }
function geminiKey(){ return process.env.GEMINI_API_KEY || loadKeys().gemini || ''; }
function openaiKey(){ return process.env.OPENAI_API_KEY || loadKeys().openai || ''; }

export const TENSES = [
  'Present Simple','Present Continuous','Present Perfect','Present Perfect Continuous',
  'Past Simple','Past Continuous','Past Perfect','Past Perfect Continuous',
  'Future Simple','Future Continuous','Future Perfect','Future Perfect Continuous'];

export const JP_CATEGORIES = ['Hiragana','Katakana','Kosakata','Partikel','Kalimat Dasar'];
const CATEGORIES = { english: TENSES, japanese: JP_CATEGORIES };
const SEED_FILE = path.join(__dirname, 'data', 'soal-bawaan.json');
let SEED = [];
try { SEED = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')); }
catch { console.log('⚠️  data/soal-bawaan.json tidak ditemukan — mulai tanpa soal bawaan.'); }
try { SEED = SEED.concat(JSON.parse(fs.readFileSync(path.join(__dirname,'data','soal-jepang.json'),'utf8'))); } catch {}

function loadDataFile() {
  let data = [];
  try { data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch {}
  // Gabungkan soal bawaan yang belum ada (mis. setelah update versi),
  // tanpa menghapus soal manual/AI yang sudah ditambahkan admin.
  const key = q => q.tense + '|' + q.question;
  const have = new Set(data.map(key));
  const added = SEED.filter(q => !have.has(key(q)));
  return data;
}
function saveData(data) {
  cache.soal=data; dbSet('soal',data);
  try{ fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }catch{}
}
let questions = [];

// Jenjang: SD hanya soal SD; SMP = soal umum + SMP; SMA = soal umum + SMA.
function forLevel(list, level) {
  const lv = String(level || 'all').toUpperCase();
  if (lv === 'SD') return list.filter(q => q.level === 'SD');
  if (lv === 'SMP') return list.filter(q => !q.level || q.level === 'UMUM' || q.level === 'SMP');
  if (lv === 'SMA') return list.filter(q => !q.level || q.level === 'UMUM' || q.level === 'SMA');
  return list;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise(resolve => {
    let b = ''; req.on('data', c => b += c);
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}
const PASS_FILE = process.env.VERCEL ? '/tmp/admin-pass.json' : path.join(__dirname, 'data', 'admin-pass.json');
const hashPass = pw => crypto.createHash('sha256').update(String(pw)).digest('hex');
function storedPassHash(){
  if(cache.adminpass) return cache.adminpass.hash;
  try{return JSON.parse(fs.readFileSync(PASS_FILE,'utf8')).hash;}catch{return null;} }
function savePass(pw){ cache.adminpass={hash:hashPass(pw)}; dbSet('adminpass',cache.adminpass);
  try{ fs.mkdirSync(path.dirname(PASS_FILE),{recursive:true});
    fs.writeFileSync(PASS_FILE, JSON.stringify(cache.adminpass)); }catch{} }
const USERS_FILE = process.env.VERCEL ? '/tmp/users.json' : path.join(__dirname,'data','users.json');
function loadUsersFile(){ try{return JSON.parse(fs.readFileSync(USERS_FILE,'utf8'));}catch{return[];} }
function isAdmin(req) {
  const given = req.headers['x-admin-password'] || '';
  const username = String(req.headers['x-admin-username'] || '').trim().toLowerCase();
  const admins = cache.admins || [];
  if (username && admins.length) {
    const a = admins.find(x => x.username === username);
    return !!a && hashPass(given) === a.hash;
  }
  const stored = storedPassHash();
  return stored ? hashPass(given) === stored : given === ADMIN_PASSWORD;
}

// ---------- generator template (offline, tanpa API key) ----------
const TEMPLATES = {
  'Present Simple': [['He ___ coffee every morning.',['drink','drinks','drinking','drank'],1,'he tunggal + every morning: drinks.'],
    ['Birds ___ in the sky.',['fly','flies','flying','flew'],0,'birds jamak: fly.']],
  'Present Continuous': [['Listen! Someone ___ at the door.',['knock','knocks','is knocking','knocked'],2,'Listen! = sedang: is knocking.'],
    ['I ___ a letter right now.',['write','writes','am writing','wrote'],2,'right now: am writing.']],
  'Past Simple': [['We ___ to Jambi last week.',['go','went','goes','going'],1,'last week: went.'],
    ['He ___ his keys yesterday.',['lose','lost','loses','losing'],1,'yesterday: lost.']],
  'Future Simple': [['It ___ rain tomorrow.',['will','is','was','has'],0,'tomorrow: will rain.'],
    ['We ___ a party next Saturday.',['will have','has','had','having'],0,'next Saturday: will have.']],
};
function templateGenerate(tense, count) {
  const pool = TEMPLATES[tense] || SEED.filter(s => s.tense === tense)
    .map(s => [s.question, s.options, s.answer, s.explanation]);
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = pool[i % pool.length];
    out.push({ subject: 'english', tense, question: t[0], options: t[1], answer: t[2],
      explanation: t[3], source: 'template' });
  }
  return out;
}

// ---------- generator AI (Gemini / OpenAI bila API key ada) ----------
async function aiGenerate(tense, count, level, subject) {
  const prompt = (subject === 'japanese'
    ? `Buat ${count} soal pilihan ganda bahasa Jepang kategori "${tense}" untuk pemula Indonesia, pakai huruf Jepang dan romaji bila perlu. `
    : `Buat ${count} soal pilihan ganda bahasa Inggris tentang tense "${tense}" `) +
    `untuk level ${level || 'SMP'}. Setiap soal: kalimat dengan ___ untuk kata yang hilang, ` +
    `4 pilihan jawaban, indeks jawaban benar (0-3), dan penjelasan singkat bahasa Indonesia. ` +
    `Balas HANYA JSON array: [{"question":"...","options":["a","b","c","d"],"answer":0,"explanation":"..."}]`;
  let text = '';
  if (geminiKey()) {
    const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    const errors = [];
    for (const model of models) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=` + geminiKey(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      const j = await r.json().catch(() => ({}));
      text = j.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (text) break;
      errors.push(model + ': ' + (j.error?.message || ('HTTP ' + r.status)));
    }
    if (!text) throw new Error('Gemini menolak — ' + errors.join(' | '));
  } else if (openaiKey()) {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + openaiKey() },
      body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }] }) });
    const j = await r.json().catch(() => ({}));
    text = j.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('OpenAI menolak — ' + (j.error?.message || ('HTTP ' + r.status)));
  } else return null;
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('AI tidak mengembalikan JSON soal');
  let arr = null;
  const cleaned = m[0].replace(/,\s*([}\]])/g, '$1');
  try { arr = JSON.parse(cleaned); } catch {}
  if (!Array.isArray(arr)) {
    // selamatkan objek soal satu per satu yang masih utuh
    arr = [];
    for (const om of cleaned.matchAll(/\{[^{}]*\}/g)) {
      try { const o = JSON.parse(om[0]); if (o.question && Array.isArray(o.options)) arr.push(o); } catch {}
    }
  }
  if (!arr.length) throw new Error('JSON dari AI rusak, coba Generate lagi');
  return arr.filter(q => q && q.question && Array.isArray(q.options) && q.options.length >= 4)
    .slice(0, count).map(q => ({
    subject: subject || 'english', tense, question: String(q.question), options: q.options.map(String).slice(0, 4),
    answer: Number(q.answer) || 0, explanation: String(q.explanation || ''), source: 'ai' }));
}

export const handler = async (req, res) => {
  await ensureInit();
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // halaman
  if (p === '/' || p === '/admin' || p === '/kuis' || p === '/menulis' || p === '/game' || p === '/tebak' || p === '/kuis-jepang' || p === '/susun' || p === '/susun-inggris' || p === '/memory' || p === '/balapan' || p === '/dengarkan' || p === '/ular' || p === '/jelajah-nusantara' || p === '/hijaiyah') {
    const file = path.join(__dirname, 'public',
      p === '/' ? 'index.html' : p === '/kuis' ? 'kuis.html' : p === '/menulis' ? 'menulis.html' : p === '/game' ? 'game.html' : p === '/tebak' ? 'tebak.html' : p === '/kuis-jepang' ? 'kuis-jepang.html' : p === '/susun' ? 'susun.html' : p === '/susun-inggris' ? 'susun-inggris.html' : p === '/memory' ? 'memory.html' : p === '/balapan' ? 'balapan.html' : p === '/dengarkan' ? 'dengarkan.html' : p === '/ular' ? 'ular.html' : p === '/jelajah-nusantara' ? 'jelajah-nusantara.html' : p === '/hijaiyah' ? 'hijaiyah.html' : 'admin.html');
    return fs.readFile(file, (e, d) => e ? send(res, 500, 'halaman tidak ditemukan', 'text/plain')
      : send(res, 200, d.toString(), MIME['.html']));
  }
  if (p === '/logo-lso.png' || p === '/og-lso.png') {
    return fs.readFile(path.join(__dirname, 'public', p.slice(1)),
      (e, d) => e ? send(res, 404, 'logo tidak ditemukan', 'text/plain')
        : (res.writeHead(200, { 'Content-Type': 'image/png' }), res.end(d)));
  }
  if (p === '/api/galeri' && req.method === 'GET') {
    return send(res, 200, cache.galeri || []);
  }
  if (p === '/api/konten' && req.method === 'GET') {
    return send(res, 200, cache.konten || { kegiatan:[], event:[] });
  }
  // ---- Member: daftar/login email+password ----
  const loadUsers=()=>cache.users||[];
  const saveUsers=u=>{cache.users=u; dbSet('users',u);
    try{fs.mkdirSync(path.dirname(USERS_FILE),{recursive:true});
      fs.writeFileSync(USERS_FILE,JSON.stringify(u,null,1));}catch{}};
  const userHash=(email,pw)=>crypto.createHash('sha256').update(email+':'+pw).digest('hex');
  if ((p==='/api/register'||p==='/api/login') && req.method==='POST') {
    const b=await readBody(req);
    const email=String(b.email||'').trim().toLowerCase();
    const name=String(b.name||'').trim();
    const pw=String(b.password||'');
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      return send(res,400,{error:'format email tidak valid'});
    if(pw.length<6) return send(res,400,{error:'password minimal 6 karakter'});
    const users=loadUsers();
    let u=users.find(x=>x.email===email);
    if(p==='/api/register'){
      if(u) return send(res,400,{error:'email sudah terdaftar, silakan login'});
      if(!name) return send(res,400,{error:'nama wajib diisi'});
      u={name,email,hash:userHash(email,pw),joined:new Date().toISOString(),
         lastVisit:new Date().toISOString(),visits:1,token:crypto.randomUUID()};
      users.push(u);
    } else {
      if(!u||u.hash!==userHash(email,pw))
        return send(res,401,{error:'email atau password salah'});
      u.lastVisit=new Date().toISOString(); u.visits=(u.visits||0)+1;
      u.token=crypto.randomUUID();
    }
    saveUsers(users);
    return send(res,200,{token:u.token,name:u.name,email:u.email});
  }
  const memberOk=()=>{const t=req.headers['x-user-token'];
    return t && loadUsers().some(u=>u.token===t);};
  // API publik: daftar tense + soal untuk main
  if (p === '/api/tenses') {
    const subject = url.searchParams.get('subject') === 'japanese' ? 'japanese' : 'english';
    const pool = forLevel(questions.filter(q => (q.subject || 'english') === subject),
      url.searchParams.get('level'));
    return send(res, 200, CATEGORIES[subject].map(t =>
      ({ name: t, count: pool.filter(q => q.tense === t).length })));
  }
  if (p === '/api/questions' && req.method === 'GET') {
    if (!memberOk()) return send(res, 401, { error: 'daftar/login dulu untuk main' });
    const tense = url.searchParams.get('tense');
    const subject = url.searchParams.get('subject') === 'japanese' ? 'japanese' : 'english';
    let list = forLevel(questions.filter(q => (q.subject || 'english') === subject),
      url.searchParams.get('level'));
    if (tense && tense !== 'all') list = list.filter(q => q.tense === tense);
    return send(res, 200, list);
  }
  if (p === '/api/susun-inggris' && req.method === 'GET') {
    return send(res, 200, cache.susunInggris || []);
  }
  if (p === '/api/peringkat' && req.method === 'GET') {
    const subject = ['japanese','nusantara','hijaiyah'].includes(url.searchParams.get('subject'))
      ? url.searchParams.get('subject') : 'english';
    const list = (cache.skor || []).filter(x => x.subject === subject)
      .sort((a,b)=>b.skor-a.skor || a.tanggal-b.tanggal).slice(0,20)
      .map(x=>({nama:x.nama, kelas:x.kelas||'', skor:x.skor, total:x.total, tanggal:x.tanggal}));
    return send(res, 200, list);
  }
  if (p === '/api/skor' && req.method === 'POST') {
    const b = await readBody(req);
    const subject = ['japanese','nusantara','hijaiyah'].includes(b.subject) ? b.subject : 'english';
    const skor = Math.max(0, Math.min(100000, Number(b.skor)||0));
    const total = Math.max(0, Math.min(100000, Number(b.total)||0));
    let nama, email = '', kelas = '';
    if (subject === 'nusantara' || subject === 'hijaiyah') {
      // Jelajah Nusantara: pemain masuk dengan nama + kelas, tanpa akun
      nama = String(b.nama || '').trim().slice(0, 40);
      kelas = ['5A','5B','6A','SD','SMP','SMA','Umum'].includes(b.kelas) ? b.kelas : '';
      if (!nama || !kelas) return send(res, 400, { error: 'nama dan kelas wajib diisi' });
    } else {
      const t = req.headers['x-user-token'];
      const u = (cache.users||[]).find(x=>x.token && x.token===t);
      if (!u) return send(res, 401, { error: 'login dulu' });
      nama = u.name; email = u.email;
    }
    cache.skor = [...(cache.skor||[]), {nama, email, kelas, subject, skor, total, tanggal:Date.now()}]
      .sort((a,b)=>b.tanggal-a.tanggal).slice(0,1000);
    dbSet('skor', cache.skor);
    return send(res, 200, { ok:true });
  }
  // API admin
  if (p === '/api/admin/reset-password' && req.method === 'POST') {
    const b = await readBody(req);
    const proof = String(b.proof || '').trim();
    const okProof = (geminiKey() && proof === geminiKey()) || (openaiKey() && proof === openaiKey());
    if (!okProof) return send(res, 401, { error: 'bukti reset salah — masukkan API key AI yang terdaftar di server' });
    if (!b.newPassword || String(b.newPassword).length < 6)
      return send(res, 400, { error: 'password baru minimal 6 karakter' });
    savePass(b.newPassword);
    return send(res, 200, { ok: true });
  }
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { error: 'password admin salah' });
    if (p === '/api/admin/konten' && req.method === 'POST') {
      const b = await readBody(req);
      cache.konten = { kegiatan: Array.isArray(b.kegiatan)?b.kegiatan:[],
                       event: Array.isArray(b.event)?b.event:[] };
      dbSet('konten', cache.konten);
      return send(res, 200, { ok:true });
    }
    if (p === '/api/admin/galeri' && req.method === 'POST') {
      const b = await readBody(req);
      const foto = Array.isArray(b.foto) ? b.foto : [];
      const valid = foto.filter(f => f && typeof f.src === 'string'
        && f.src.startsWith('data:image/') && f.src.length < 900000)
        .map(f => ({ id: crypto.randomUUID(), src: f.src,
                     ket: String(f.ket || '').slice(0, 200) }));
      if (!valid.length) return send(res, 400, { error: 'tidak ada foto valid (maks ±650KB per foto setelah kompres)' });
      cache.galeri = [...valid, ...(cache.galeri || [])].slice(0, 60);
      dbSet('galeri', cache.galeri);
      return send(res, 200, { ok: true, ditambah: valid.length, total: cache.galeri.length });
    }
    if (p.startsWith('/api/admin/galeri/') && req.method === 'DELETE') {
      const id = decodeURIComponent(p.split('/').pop());
      cache.galeri = (cache.galeri || []).filter(f => f.id !== id);
      dbSet('galeri', cache.galeri);
      return send(res, 200, { ok: true, total: cache.galeri.length });
    }
    if (p === '/api/admin/members' && req.method === 'GET') {
      const users=loadUsers().map(({name,email,joined,lastVisit,visits})=>
        ({name,email,joined,lastVisit,visits}));
      return send(res, 200, users);
    }
    if (p === '/api/admin/members' && req.method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email||'').trim().toLowerCase();
      const name = String(b.name||'').trim();
      const pw = String(b.password||'');
      if (!name) return send(res,400,{error:'nama wajib diisi'});
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        return send(res,400,{error:'format email tidak valid'});
      if (pw.length<6) return send(res,400,{error:'password minimal 6 karakter'});
      const users=loadUsers();
      if (users.some(x=>x.email===email))
        return send(res,400,{error:'email sudah terdaftar'});
      users.push({name,email,hash:userHash(email,pw),joined:new Date().toISOString(),
        lastVisit:null,visits:0,token:crypto.randomUUID()});
      saveUsers(users);
      return send(res,201,{ok:true,total:users.length});
    }
    if (p.startsWith('/api/admin/members/') && req.method === 'PUT') {
      const emailLama = decodeURIComponent(p.split('/').pop()).toLowerCase();
      const b = await readBody(req);
      const users=loadUsers();
      const u=users.find(x=>x.email===emailLama);
      if(!u) return send(res,404,{error:'member tidak ditemukan'});
      const name=String(b.name||'').trim();
      const email=String(b.email||emailLama).trim().toLowerCase();
      if(!name) return send(res,400,{error:'nama wajib diisi'});
      if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        return send(res,400,{error:'format email tidak valid'});
      if(email!==emailLama && users.some(x=>x.email===email))
        return send(res,400,{error:'email sudah dipakai member lain'});
      u.name=name;
      if(email!==emailLama){ u.email=email; u.token=crypto.randomUUID(); }
      if(b.password){
        if(String(b.password).length<6)
          return send(res,400,{error:'password minimal 6 karakter'});
        u.hash=userHash(u.email,String(b.password));
      } else if(email!==emailLama){
        return send(res,400,{error:'ganti email wajib sekalian isi password baru'});
      }
      saveUsers(users);
      return send(res,200,{ok:true});
    }
    if (p.startsWith('/api/admin/members/') && req.method === 'DELETE') {
      const email = decodeURIComponent(p.split('/').pop()).toLowerCase();
      const users=loadUsers().filter(x=>x.email!==email);
      saveUsers(users);
      return send(res,200,{ok:true,total:users.length});
    }
    if (p === '/api/admin/admins' && req.method === 'GET') {
      return send(res,200,(cache.admins||[]).map(a=>({username:a.username,created:a.created,password:a.pw||null})));
    }
    if (p === '/api/admin/admins' && req.method === 'POST') {
      const b=await readBody(req);
      const username=String(b.username||'').trim().toLowerCase();
      const pw=String(b.password||'');
      if(!/^[a-z0-9_.-]{3,30}$/.test(username))
        return send(res,400,{error:'username 3-30 karakter: huruf kecil, angka, titik, strip, garis bawah'});
      if(pw.length<6) return send(res,400,{error:'password minimal 6 karakter'});
      cache.admins=cache.admins||[];
      if(cache.admins.some(a=>a.username===username))
        return send(res,400,{error:'username admin sudah ada'});
      cache.admins.push({username,hash:hashPass(pw),pw,created:new Date().toISOString()});
      dbSet('admins',cache.admins);
      return send(res,201,{ok:true,total:cache.admins.length});
    }
    if (p.startsWith('/api/admin/admins/') && req.method === 'PUT') {
      const username=decodeURIComponent(p.split('/').pop()).toLowerCase();
      const b=await readBody(req);
      const a=(cache.admins||[]).find(x=>x.username===username);
      if(!a) return send(res,404,{error:'admin tidak ditemukan'});
      if(String(b.password||'').length<6)
        return send(res,400,{error:'password baru minimal 6 karakter'});
      a.hash=hashPass(String(b.password)); a.pw=String(b.password);
      dbSet('admins',cache.admins);
      return send(res,200,{ok:true});
    }
    if (p.startsWith('/api/admin/admins/') && req.method === 'DELETE') {
      const username=decodeURIComponent(p.split('/').pop()).toLowerCase();
      if((cache.admins||[]).length<=1)
        return send(res,400,{error:'admin terakhir tidak bisa dihapus'});
      cache.admins=(cache.admins||[]).filter(a=>a.username!==username);
      dbSet('admins',cache.admins);
      return send(res,200,{ok:true,total:cache.admins.length});
    }
    if (p === '/api/admin/change-password' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.newPassword || String(b.newPassword).length < 6)
        return send(res, 400, { error: 'password baru minimal 6 karakter' });
      savePass(b.newPassword);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/questions' && req.method === 'GET') return send(res, 200, questions);
    if (p === '/api/admin/questions' && req.method === 'POST') {
      const b = await readBody(req);
      const subject = b.subject === 'japanese' ? 'japanese' : 'english';
      if (!CATEGORIES[subject].includes(b.tense) || !b.question || !Array.isArray(b.options) || b.options.length !== 4)
        return send(res, 400, { error: 'kategori, soal, dan 4 pilihan wajib diisi' });
      const q = { id: Date.now(), subject, tense: b.tense, question: b.question, options: b.options,
        answer: Number(b.answer) || 0, explanation: b.explanation || '',
        level: ['SD','SMP','SMA'].includes(b.level) ? b.level : 'UMUM', source: 'manual' };
      questions.push(q); saveData(questions);
      return send(res, 201, q);
    }
    const del = p.match(/^\/api\/admin\/questions\/(\d+)$/);
    if (del && req.method === 'DELETE') {
      questions = questions.filter(q => q.id !== Number(del[1])); saveData(questions);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/apikey' && req.method === 'POST') {
      const b = await readBody(req);
      const keys = loadKeys();
      if (b.provider === 'gemini') keys.gemini = String(b.key || '').trim();
      else if (b.provider === 'openai') keys.openai = String(b.key || '').trim();
      else return send(res, 400, { error: 'provider harus gemini/openai' });
      fs.mkdirSync(path.dirname(KEYS_FILE), { recursive: true });
      cache.apikeys=keys; dbSet('apikeys',keys);
      try{fs.writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2));}catch{}
      return send(res, 200, { ok: true, ai: geminiKey() ? 'Gemini aktif' : openaiKey() ? 'OpenAI aktif' : 'template offline' });
    }
    if (p === '/api/admin/susun-inggris' && req.method === 'GET') {
      return send(res, 200, cache.susunInggris || []);
    }
    if (p === '/api/admin/susun-inggris' && req.method === 'POST') {
      const b = await readBody(req);
      const level = ['easy','medium','hard'].includes(b.level) ? b.level : 'easy';
      const kalimat = String(b.kalimat||'').trim();
      if (kalimat.split(/\s+/).length < 2)
        return send(res, 400, { error: 'kalimat minimal 2 kata' });
      const item = { id: Date.now()+Math.random(), level, kalimat,
        arti: String(b.arti||'').trim(), gambar: String(b.gambar||'🧩').trim() || '🧩',
        source: 'manual' };
      cache.susunInggris = [...(cache.susunInggris||[]), item];
      dbSet('susunInggris', cache.susunInggris);
      return send(res, 201, { ok:true, added:1, total:cache.susunInggris.length });
    }
    if (p.startsWith('/api/admin/susun-inggris/') && req.method === 'DELETE') {
      const id = p.split('/').pop();
      cache.susunInggris = (cache.susunInggris||[]).filter(x=>String(x.id)!==id);
      dbSet('susunInggris', cache.susunInggris);
      return send(res, 200, { ok:true, total:cache.susunInggris.length });
    }
    if (p === '/api/admin/generate-susun-inggris' && req.method === 'POST') {
      const b = await readBody(req);
      const level = ['easy','medium','hard'].includes(b.level) ? b.level : 'easy';
      const count = Math.min(20, Math.max(1, Number(b.count)||5));
      const desc = level==='easy' ? 'kalimat sederhana 3-5 kata untuk pemula'
        : level==='medium' ? 'kalimat 6-8 kata tingkat menengah'
        : 'kalimat kompleks 8-12 kata tingkat lanjut';
      const prompt = `Buat ${count} soal susun kalimat bahasa Inggris: ${desc}. ` +
        `Setiap soal: kalimat bahasa Inggris yang benar, arti bahasa Indonesia, dan satu emoji ilustrasi yang cocok. ` +
        `Balas HANYA JSON array: [{"kalimat":"...","arti":"...","gambar":"🐱"}]`;
      try {
        let text='';
        if (geminiKey()) {
          const models=['gemini-3.5-flash-lite','gemini-2.5-flash','gemini-2.0-flash'];
          const errors=[];
          for (const model of models) {
            const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=`+geminiKey(),
              {method:'POST',headers:{'Content-Type':'application/json'},
               body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
            const j = await r.json().catch(()=>({}));
            text = j.candidates?.[0]?.content?.parts?.[0]?.text || '';
            if (text) break;
            errors.push(model+': '+(j.error?.message||('HTTP '+r.status)));
          }
          if (!text) throw new Error('Gemini menolak — '+errors.join(' | '));
        } else if (openaiKey()) {
          const r = await fetch('https://api.openai.com/v1/chat/completions',
            {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+openaiKey()},
             body:JSON.stringify({model:'gpt-4o-mini',messages:[{role:'user',content:prompt}]})});
          const j = await r.json().catch(()=>({}));
          text = j.choices?.[0]?.message?.content || '';
          if (!text) throw new Error('OpenAI menolak — '+(j.error?.message||('HTTP '+r.status)));
        } else return send(res, 400, { error: 'API key AI belum ada, isi dulu di kartu API Key AI' });
        const m = text.match(/\[[\s\S]*\]/);
        if (!m) throw new Error('AI tidak mengembalikan JSON');
        let arr=null;
        const cleaned=m[0].replace(/,\s*([}\]])/g,'$1');
        try{arr=JSON.parse(cleaned);}catch{}
        if(!Array.isArray(arr)){arr=[];
          for(const om of cleaned.matchAll(/\{[^{}]*\}/g)){
            try{const o=JSON.parse(om[0]);if(o.kalimat)arr.push(o);}catch{}}}
        const items=arr.filter(o=>o&&o.kalimat).slice(0,count).map(o=>({
          id:Date.now()+Math.random(),level,kalimat:String(o.kalimat).trim(),
          arti:String(o.arti||'').trim(),gambar:String(o.gambar||'🧩').trim()||'🧩',source:'ai'}));
        if(!items.length) throw new Error('JSON dari AI rusak, coba Generate lagi');
        cache.susunInggris=[...(cache.susunInggris||[]),...items];
        dbSet('susunInggris',cache.susunInggris);
        return send(res,201,{ok:true,added:items.length,total:cache.susunInggris.length});
      } catch(e){ return send(res,500,{error:'Generator gagal: '+e.message}); }
    }
    if (p === '/api/admin/generate' && req.method === 'POST') {
      const b = await readBody(req);
      const subject = b.subject === 'japanese' ? 'japanese' : 'english';
      const tense = CATEGORIES[subject].includes(b.tense) ? b.tense : CATEGORIES[subject][0];
      const count = Math.min(20, Math.max(1, Number(b.count) || 5));
      try {
        const made = (await aiGenerate(tense, count, b.level, subject)) || templateGenerate(tense, count).map(q=>({...q,subject}));
        const saved = made.map(q => ({ ...q, level: ['SD','SMP','SMA'].includes(b.level) ? b.level : 'SMP', id: Date.now() + Math.random() }));
        questions.push(...saved); saveData(questions);
        return send(res, 201, { added: saved.length, source: saved[0]?.source, questions: saved });
      } catch (e) { return send(res, 500, { error: 'Generator gagal: ' + e.message }); }
    }
    return send(res, 404, { error: 'tidak ditemukan' });
  }
  send(res, 404, { error: 'tidak ditemukan' });
};
const server = http.createServer(handler);
export default handler;
if (!process.env.VERCEL) server.listen(PORT, () => {
  console.log('');
  console.log('🐱 Kuis Tenses Web — Kiko si Kucing Grammar');
  console.log(`🎮 Game  : http://localhost:${PORT}`);
  console.log(`🛠️  Admin : http://localhost:${PORT}/admin  (password: ${ADMIN_PASSWORD === 'admin123' ? 'admin123 — ganti lewat env ADMIN_PASSWORD' : 'sesuai env'})`);
  console.log(`🤖 AI    : ${process.env.GEMINI_API_KEY ? 'Gemini aktif' : process.env.OPENAI_API_KEY ? 'OpenAI aktif' : 'template offline (isi GEMINI_API_KEY/OPENAI_API_KEY untuk AI asli)'}`);
  console.log(`📚 Soal  : ${questions.length} soal tersimpan di data/soal.json`);
  console.log('   Tekan Ctrl+C untuk berhenti.');
});
