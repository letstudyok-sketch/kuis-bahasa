# Online-kan Kuis Bahasa — Render (gratis)

Render free: tanpa kartu kredit, dapat alamat https://namamu.onrender.com.
Catatan: layanan gratis tidur setelah 15 menit tanpa pengunjung; pengunjung
pertama menunggu ±1 menit sampai bangun. Data soal yang ditambah lewat admin
online bisa hilang saat server restart/deploy ulang (disk gratis tidak permanen),
jadi soal penting tetap simpan juga di PC.

## Langkah
1. Buat akun GitHub (github.com) dan Render (render.com) — bisa daftar pakai Google.
2. Di GitHub: New repository, nama `kuis-bahasa`, Public, Create.
3. Upload semua isi folder ini ke repository itu (Add file → Upload files),
   termasuk folder `public` dan `data`. JANGAN upload `data/keys.json`.
4. Di Render: New → Blueprint → hubungkan repository `kuis-bahasa`.
   Render membaca `render.yaml` otomatis.
5. Saat diminta Environment Variables, isi:
   - `ADMIN_PASSWORD` = password admin pilihanmu (jangan admin123!)
   - `GEMINI_API_KEY` = API key Gemini-mu
6. Klik Apply/Deploy, tunggu sampai status Live.
7. Game online di alamat yang diberikan Render, admin di alamat itu + `/admin`.
