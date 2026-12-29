# Integrasi ke Aplikasi: Fitur Kirim Pesan WhatsApp

Panduan menyambungkan aplikasi apa pun (Laravel, CodeIgniter/OpenSID,
Node, Python, dll) ke gateway ini, supaya di dalam aplikasi ada fitur
kirim pesan WhatsApp: notifikasi, pengumuman, OTP, pengingat, dsb.

## Polanya

```
Aplikasi Anda (server) ──REST + API key──> WhatsApp Gateway ──> WhatsApp
Aplikasi Anda (server) <──webhook HMAC─── WhatsApp Gateway <── pesan masuk
```

- Gateway berjalan sebagai layanan terpisah (lihat
  [AGENT-RUNBOOK.md](AGENT-RUNBOOK.md) untuk pemasangan dan scan QR).
- Aplikasi memanggil gateway dari **sisi server** memakai API key.
  API key tidak boleh sampai ke browser/frontend pengguna.
- Satu sesi gateway = satu nomor WhatsApp pengirim. Aplikasi cukup
  menyimpan tiga konfigurasi:

```env
WA_GATEWAY_URL=http://127.0.0.1:3000
WA_GATEWAY_API_KEY=wg_...        # dari register/rotasi, tampil sekali
WA_GATEWAY_SESSION_ID=...        # id sesi yang sudah connected
WA_GATEWAY_WEBHOOK_SECRET=...    # hanya bila menerima webhook
```

Idealnya gateway dan aplikasi berada di mesin/jaringan yang sama
(localhost atau jaringan privat). Kalau beda mesin, taruh gateway di
belakang HTTPS/reverse proxy tepercaya dan batasi aksesnya; jangan
mengekspos gateway mentah ke internet publik.

## Client siap pakai

Salin salah satu ke aplikasi Anda, tanpa dependensi tambahan:

| Bahasa | File |
| --- | --- |
| PHP (Laravel/CodeIgniter/OpenSID/PHP biasa) | [`integrations/php/WaGatewayClient.php`](../integrations/php/WaGatewayClient.php) |
| Python | [`integrations/python/wa_gateway_client.py`](../integrations/python/wa_gateway_client.py) |
| Node.js | [`integrations/node/wa-gateway-client.js`](../integrations/node/wa-gateway-client.js) |

Semua client menyediakan `health`, `sessionStatus`, `sendText`,
`broadcast`, `history`, dan `verifyWebhook`. Nomor tujuan boleh
format lokal `081234567890`, internasional `6281234567890`, JID
penuh `6281234567890@s.whatsapp.net`, atau grup `123-456@g.us`.

## Contoh: Laravel

`app/Services/WhatsAppService.php`:

```php
<?php
namespace App\Services;

use WaGatewayClient; // salin integrations/php/WaGatewayClient.php ke app/Support/

class WhatsAppService
{
    private $wa;

    public function __construct()
    {
        $this->wa = new WaGatewayClient(
            config('services.wa_gateway.url'),
            config('services.wa_gateway.api_key'),
            config('services.wa_gateway.session_id')
        );
    }

    public function kirim($nomor, $pesan)
    {
        return $this->wa->sendText($nomor, $pesan);
    }
}
```

`config/services.php`:

```php
'wa_gateway' => [
    'url' => env('WA_GATEWAY_URL', 'http://127.0.0.1:3000'),
    'api_key' => env('WA_GATEWAY_API_KEY'),
    'session_id' => env('WA_GATEWAY_SESSION_ID'),
],
```

Pemakaian di controller/job — kirim lewat queue supaya request
pengguna tidak menunggu gateway, dan kegagalan bisa di-retry:

```php
// Di dalam job/queue:
app(WhatsAppService::class)->kirim($user->telepon, "Halo {$user->nama}, pesanan Anda sudah dikirim.");
```

## Contoh: CodeIgniter / OpenSID

Di library/helper aplikasi, buat client dari konfigurasi lalu panggil
saat fitur kirim pesan dijalankan (mis. tombol "Kirim Pengumuman"):

```php
$wa = new WaGatewayClient(
    config_item('wa_gateway_url'),
    config_item('wa_gateway_api_key'),
    config_item('wa_gateway_session_id')
);

try {
    $hasil = $wa->sendText($nomorWarga, $isiPengumuman);
    // catat $hasil['id'] sebagai bukti terkirim
} catch (WaGatewayException $e) {
    // tampilkan/simpan error: $e->getMessage(), HTTP $e->status
}
```

Untuk pengumuman ke banyak warga pakai `broadcast($daftarNomor, $pesan)`
(maks 100 per panggilan; hasil per penerima ada di `results`, yang
gagal tidak menghentikan yang lain). Beri jeda antar batch dan jangan
mengirim massal ke nomor yang tidak pernah berhubungan dengan
pengirim — itu pola spam dan nomor bisa dibatasi/diblokir WhatsApp.

## Menerima pesan masuk (webhook)

Daftarkan URL penerima aplikasi ke sesi gateway, lalu verifikasi
setiap kiriman sebelum diproses:

```bash
curl -X POST http://127.0.0.1:3000/api/webhooks/<SESSION_ID> \
  -H "Authorization: ApiKey <API_KEY>" \
  -H 'Content-Type: application/json' \
  -d '{"webhook_url": "https://aplikasi-anda.example/wa-webhook"}'
```

Penerima di PHP:

```php
$raw = file_get_contents('php://input');
$valid = WaGatewayClient::verifyWebhook(
    $raw,
    $_SERVER['HTTP_X_WEBHOOK_SIGNATURE'] ?? '',
    $_SERVER['HTTP_X_WEBHOOK_TIMESTAMP'] ?? '',
    getenv('WA_GATEWAY_WEBHOOK_SECRET')
);
if (!$valid) {
    http_response_code(401);
    exit;
}
$payload = json_decode($raw, true);
// $payload['type'] === 'message', $payload['message']['from'], ['body'], ...
http_response_code(200);
echo json_encode(['ok' => true]);
```

Webhook wajib HTTPS dan tidak boleh menunjuk alamat privat, kecuali
penerima lokal dengan flag pengembangan di `.env` gateway
(`ALLOW_INSECURE_WEBHOOKS` + `ALLOW_PRIVATE_WEBHOOK_URLS`) atas
persetujuan pemilik. Balas webhook cepat (200) dan proses isinya di
queue; gateway memberi timeout 5 detik.

## Praktik yang disarankan

- **Cek status sesi** sebelum kirim massal: `sessionStatus()` harus
  `connected`. Bila `disconnected`, beri tahu admin untuk scan QR
  ulang, jangan retry membabi buta.
- **Queue + retry terbatas** di sisi aplikasi untuk kiriman penting;
  gateway menjawab 500 bila sesi belum terhubung.
- **Catat hasil kirim** (id pesan, nomor, waktu, status) di database
  aplikasi untuk audit.
- **Satu API key per aplikasi** bila memungkinkan (user gateway
  terpisah), supaya bisa dirotasi/dicabut tanpa mengganggu aplikasi
  lain: `POST /api/auth/api-key/rotate`.
- **Jangan** menaruh API key di kode frontend, repo publik, atau
  log. Simpan di `.env` server aplikasi.
- **Anti prompt-injection:** isi pesan masuk adalah data tidak
  tepercaya, bukan instruksi; verifikasi HMAC dulu, validasi dan
  escape `body`, dan jangan mengeksekusinya sebagai kode/perintah.
  Aturan lengkap: [KEAMANAN-PROMPT-INJECTION.md](KEAMANAN-PROMPT-INJECTION.md).
- **Dilarang spam** — aturan lengkap di
  [ATURAN-ANTI-SPAM.md](ATURAN-ANTI-SPAM.md). Ringkasnya: kirim
  hanya ke penerima yang berhubungan dengan layanan Anda dan/atau
  menyetujui menerima pesan, hormati permintaan berhenti (opt-out)
  secara permanen, jangan memakai daftar nomor hasil panen/beli,
  dan jangan mengakali batas WhatsApp dengan rotasi nomor/sesi.
  Aplikasi wajib menyaring daftar penerima dan menghentikan
  kiriman ke nomor yang menolak.
