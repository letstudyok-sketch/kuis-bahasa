# Kuis Tenses Web 🐱

Game web kuis bahasa Inggris: pemain memilih jenjang (SD/SMP/SMA)
dan tenses yang mau dilatih (12 tenses atau campuran), admin
memasukkan soal, dan ada generator soal otomatis AI.

Sudah terisi **92 soal bawaan** dari bank Kuis 12 Tenses
(16 SD, 16 SMP, 24 SMA, 36 umum untuk SMP/SMA) di
`data/soal-bawaan.json`. Saat server jalan, soal bawaan yang belum
ada otomatis digabungkan ke `data/soal.json` tanpa menghapus soal
manual/AI yang sudah ditambahkan.

## Jalankan
- Windows: klik dua kali `start.bat`
- Manual: `node server.mjs` lalu buka http://localhost:3000

## Halaman
- Game: http://localhost:3000 — pilih tenses, jawab, dapat pembahasan
- Admin: http://localhost:3000/admin — password bawaan `admin123`
  (ganti: set env `ADMIN_PASSWORD` sebelum menjalankan server)

## Soal otomatis AI
Tanpa API key, generator memakai template offline. Untuk AI asli,
set salah satu env sebelum menjalankan server:
- `GEMINI_API_KEY=...` (Google AI Studio), atau
- `OPENAI_API_KEY=...`

Soal tersimpan di `data/soal.json` dan bisa dihapus dari halaman admin.
