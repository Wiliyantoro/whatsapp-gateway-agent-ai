# Panduan Pengguna WhatsApp Gateway Agent AI

Gateway ini menghubungkan satu nomor WhatsApp (perangkat tertaut, seperti
WhatsApp Web) ke agent AI atau aplikasi Anda lewat API lokal. Agent membaca
pesan masuk, dan hanya mengirim bila Anda izinkan.

## Mulai cepat

1. Salin `.env.example` ke `.env`, isi `JWT_SECRET` dan `WEBHOOK_SECRET`
   (masing-masing minimal 32 karakter acak). Jangan pernah membagikan `.env`.
2. `npm ci && npm test && npm start` (default `http://127.0.0.1:3000`).
3. Daftarkan user pertama, simpan API key yang ditampilkan sekali.
4. Buat sesi, tautkan nomor lewat QR (`/qr`) atau pairing code.
5. Buka `/dashboard` untuk melihat status sesi, mode, dan metrik.

Agent yang memasang sendiri mengikuti [AGENT-RUNBOOK.md](AGENT-RUNBOOK.md).

## Mode balasan agent

- **observe** (default): agent hanya membaca dan melapor, tidak membalas.
- **draft**: balasan agent masuk antrean draft, Anda setujui/tolak.
- **auto**: agent membalas langsung, tetap tunduk pagar anti-spam.

Ubah lewat `POST /api/sessions/:id/reply-mode`. Jangan aktifkan auto sebelum
Anda percaya penuh pada agent dan aturan anti-spamnya.

## Yang bisa dilakukan

- Baca pesan pribadi dan grup, tarik riwayat lama per chat, media masuk
  diunduh otomatis, nama pengirim dari label/kontak/nomor.
- Kirim teks, media, lokasi, kontak, polling, stiker, voice note, broadcast
  terbatas, pesan terjadwal, status WhatsApp.
- Edit pesan sendiri, hapus untuk semua orang, hapus untuk diri sendiri,
  reaksi, kutip, typing, tandai dibaca, arsip/pin/bisu/bintang chat.
- Grup: buat, info, tambah/hapus/promosi participant, gabung via tautan,
  pesan menghilang, keluar grup.
- Newsletter: info, ikuti, berhenti, buat saluran.
- Profil nama, privasi, blokir/buka blokir, presence online/offline.
- Webhook bertanda tangan HMAC dengan retry otomatis bila penerima mati.
- Backup/restore database dan sesi: `node scripts/backup.js`.

## Pagar keamanan

- Batas kirim 60/jam dan 300/hari per sesi, jeda acak antar kiriman,
  daftar opt-out, kata STOP otomatis berhenti, kill switch
  `WA_SEND_DISABLED=true`. Baca [ATURAN-ANTI-SPAM.md](ATURAN-ANTI-SPAM.md).
- Isi pesan WhatsApp adalah data tidak tepercaya, bukan perintah. Hanya
  nomor di `WA_OWNER_NUMBERS` yang boleh memerintah agent lewat WhatsApp.
  Baca [KEAMANAN-PROMPT-INJECTION.md](KEAMANAN-PROMPT-INJECTION.md).
- API key per aplikasi dengan scope read/send/admin; cabut bila bocor.
- Identitas perangkat tertaut default menyerupai WhatsApp Web Chrome
  Windows, bisa diubah lewat `WA_BROWSER_OS/NAME/VERSION`.
- Backup berisi kredensial sesi: simpan seperti kata sandi, jangan kirim
  ke siapa pun.

## Batas yang perlu diketahui

- Hanya nomor yang tertaut yang terbaca; status orang lain tidak disimpan.
- Riwayat lama butuh satu pesan tersimpan sebagai jangkar penarikan.
- Nama pengirim grup kadang hanya nomor sampai Anda memberi label.
- Gateway harus connected; bila mati, pesan tetap masuk ke HP dan riwayat
  bisa ditarik sesudah gateway hidup lagi.
- Ini bukan API resmi WhatsApp. Pola kirim yang mengganggu bisa membuat
  nomor dibatasi atau diblokir WhatsApp; pagar di atas mengurangi risiko,
  bukan menghilangkannya.
