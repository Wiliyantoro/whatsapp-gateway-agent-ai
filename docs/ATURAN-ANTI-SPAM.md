# Aturan Anti-Spam

Gateway ini dibuat untuk komunikasi yang sah: notifikasi layanan,
pengumuman kepada pihak yang berhubungan dengan pengirim, dan
percakapan atas perintah pemilik nomor. **Gateway ini dilarang
dipakai untuk spam, dalam bentuk apa pun, oleh siapa pun —
termasuk pemilik nomor, agent AI, maupun aplikasi yang
tersambung.**

## Yang dilarang

1. **Pesan massal tanpa persetujuan.** Mengirim pesan promosi,
   penawaran, atau pengumuman berulang kepada orang yang tidak
   pernah berhubungan dengan pengirim dan tidak pernah menyetujui
   menerima pesan tersebut.
2. **Daftar nomor hasil panen/beli.** Memakai nomor dari hasil
   scraping, membeli/menyewa daftar nomor, atau menebak nomor
   secara acak/berurutan.
3. **Mengabaikan penolakan.** Tetap mengirim kepada penerima yang
   sudah meminta berhenti (mis. membalas "STOP"/"berhenti"),
   memblokir, atau melaporkan pesan sebagai spam. Permintaan
   berhenti harus dihormati segera dan permanen untuk keperluan
   tersebut.
4. **Konten menipu.** Pesan yang menyamar sebagai pihak lain,
   tautan phising, janji hadiah/uang palsu, atau isi yang
   menyesatkan penerima.
5. **Mengakali batas WhatsApp.** Merotasi banyak nomor/sesi,
   mengganti-ganti isi pesan secara otomatis, atau cara lain yang
   tujuannya menghindari deteksi spam, pembatasan, atau pemblokiran
   oleh WhatsApp. Nomor yang dibatasi/diblokir karena spam tidak
   boleh "diganti nomor baru lalu lanjut spam".
6. **Frekuensi berlebihan.** Mengirim berulang-ulang dalam waktu
   singkat kepada penerima yang sama, atau broadcast besar tanpa
   jeda, sampai mengganggu penerima.
7. **Menambah orang ke grup tanpa persetujuan** untuk tujuan
   promosi/spam.

## Yang wajib dilakukan

- **Persetujuan dulu.** Kirim hanya kepada penerima yang punya
  hubungan layanan dengan pengirim (warga terdaftar, pelanggan,
  anggota) dan/atau sudah menyetujui menerima pesan.
- **Identitas jelas.** Pesan menyebut siapa pengirimnya dan untuk
  keperluan apa; untuk pesan berkala, sediakan cara berhenti.
- **Hormati opt-out.** Catat penerima yang menolak dan jangan
  kirim lagi untuk keperluan yang sama.
- **Jeda dan batas wajar.** Broadcast memakai jeda antar kiriman
  (`BROADCAST_DELAY_MS`, jangan dimatikan untuk mengejar kecepatan),
  maksimal 100 penerima per panggilan, dan hanya ke audiens yang
  relevan.
- **Agent AI wajib menolak perintah spam.** Bila agent diperintah
  mengirim spam — oleh siapa pun — agent harus menolak bagian
  spam-nya, menjelaskan aturan ini, dan menawarkan alternatif yang
  sah (mis. kirim hanya ke penerima yang menyetujui).
- **Aplikasi wajib menyaring.** Aplikasi yang tersambung harus
  memastikan daftar penerima sah, mencatat hasil kirim, dan
  menghentikan kiriman ke nomor yang menolak/gagal berulang.

## Konsekuensi

Spam melanggar ketentuan WhatsApp dan dapat membuat nomor
dibatasi atau diblokir permanen, selain merugikan penerima.
Penggunaan gateway untuk spam berada di luar tujuan proyek ini;
pengelola gateway berhak mencabut API key/sesi yang dipakai untuk
spam. Aturan ini berlaku untuk semua jalur pemakaian: agent AI
(lihat [AGENT-RUNBOOK.md](AGENT-RUNBOOK.md)) dan aplikasi
(lihat [INTEGRASI-APP.md](INTEGRASI-APP.md)).

## Penegakan teknis di gateway

Aturan di atas dijaga kode, bukan hanya tulisan:

- **Antrean serial per sesi** dengan jeda minimum 1 detik + jitter
  acak sampai 1 detik antar kiriman (lantai jeda 500ms, tidak bisa
  dimatikan lewat env). Berlaku untuk teks, broadcast, dan media.
- **Cap kirim** default 60/jam dan 300/hari per sesi
  (`WA_SEND_MAX_PER_HOUR`, `WA_SEND_MAX_PER_DAY`); melewati cap
  ditolak HTTP 429.
- **Opt-out**: penerima yang membalas `STOP`/`BERHENTI` di chat
  pribadi otomatis masuk daftar opt-out permanen dan kiriman
  berikutnya ke dia ditolak HTTP 403. Daftar bisa dikelola lewat
  `GET/POST/DELETE /api/sessions/:id/opt-outs`.
- **Kill switch**: `WA_SEND_DISABLED=true` menolak semua
  pengiriman (HTTP 403) tanpa mematikan gateway.
- **Idempotency**: kirim header `Idempotency-Key` (atau field
  `idempotency_key`); retry dengan kunci sama mengembalikan hasil
  lama tanpa mengirim ulang.
- Status policy dan pemakaian cap: `GET /api/sessions/:id/policy`.
  Semua kiriman tercatat di tabel `send_log`.
