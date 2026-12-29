<?php
/**
 * Client PHP untuk WhatsApp Gateway — salin file ini ke aplikasi Anda
 * (Laravel, CodeIgniter/OpenSID, PHP biasa) atau jadikan acuan.
 *
 * API key hanya boleh dipakai dari sisi server aplikasi, jangan pernah
 * dikirim ke browser/frontend.
 *
 * Contoh:
 *   $wa = new WaGatewayClient(
 *       getenv('WA_GATEWAY_URL') ?: 'http://127.0.0.1:3000',
 *       getenv('WA_GATEWAY_API_KEY'),
 *       getenv('WA_GATEWAY_SESSION_ID')
 *   );
 *   $wa->sendText('081234567890', 'Halo dari aplikasi kami');
 */
class WaGatewayException extends Exception
{
    public $status;
    public function __construct($message, $status = 0)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

class WaGatewayClient
{
    private $baseUrl;
    private $apiKey;
    private $sessionId;
    private $timeout;

    public function __construct($baseUrl, $apiKey, $sessionId, $timeout = 15)
    {
        $this->baseUrl = rtrim($baseUrl, '/');
        $this->apiKey = $apiKey;
        $this->sessionId = $sessionId;
        $this->timeout = $timeout;
    }

    /** Status gateway: ['status' => 'ok', ...] */
    public function health()
    {
        return $this->request('GET', '/health', null, false);
    }

    /** Detail sesi termasuk status: connected/connecting/disconnected. */
    public function sessionStatus()
    {
        return $this->request('GET', '/api/sessions/' . $this->sessionId);
    }

    /**
     * Kirim pesan teks. $to boleh nomor lokal (08...), nomor
     * internasional (628...), atau JID penuh (628...@s.whatsapp.net,
     * grup: 123-456@g.us).
     * @return array ['id' => ..., 'to' => ..., 'status' => 'terkirim']
     */
    public function sendText($to, $text)
    {
        return $this->request('POST', '/api/sessions/' . $this->sessionId . '/messages', [
            'to' => $to,
            'text' => $text,
        ]);
    }

    /**
     * Broadcast ke banyak penerima (maks 100). Kegagalan per penerima
     * dilaporkan di hasil, tidak menghentikan penerima lain.
     * @return array ['total' => n, 'results' => [['to'=>..., 'status'=>'terkirim'|'gagal'], ...]]
     */
    public function broadcast(array $recipients, $text)
    {
        return $this->request('POST', '/api/sessions/' . $this->sessionId . '/messages/broadcast', [
            'sessionId' => $this->sessionId,
            'recipients' => array_values($recipients),
            'text' => $text,
        ]);
    }

    /** Riwayat pesan sesi (terbaru dulu sesuai urutan gateway). */
    public function historyChat($chatId, $limit = 50)
    {
        return $this->request('GET', "/api/sessions/{$this->sessionId}/messages/history?chat_id=" . urlencode($chatId) . "&limit={$limit}");
    }
    public function pullHistory($chatId, $count = 50)
    {
        return $this->request('POST', "/api/sessions/{$this->sessionId}/history/pull", ['chat_id' => $chatId, 'count' => $count]);
    }
    public function replyMode() { return $this->request('GET', "/api/sessions/{$this->sessionId}/reply-mode"); }
    public function setReplyMode($mode) { return $this->request('POST', "/api/sessions/{$this->sessionId}/reply-mode", ['mode' => $mode]); }
    public function reply($to, $text) { return $this->request('POST', "/api/sessions/{$this->sessionId}/reply", ['to' => $to, 'text' => $text]); }
    public function drafts() { return $this->request('GET', "/api/sessions/{$this->sessionId}/drafts"); }
    public function approveDraft($id) { return $this->request('POST', "/api/sessions/{$this->sessionId}/drafts/{$id}/approve", []); }
    public function rejectDraft($id) { return $this->request('POST', "/api/sessions/{$this->sessionId}/drafts/{$id}/reject", []); }
    public function schedule($to, $text, $sendAt)
    {
        return $this->request('POST', "/api/sessions/{$this->sessionId}/schedule", ['to' => $to, 'text' => $text, 'send_at' => $sendAt]);
    }
    public function syncContacts() { return $this->request('POST', "/api/sessions/{$this->sessionId}/contacts/sync", []); }
    public function labelParticipant($jid, $label)
    {
        return $this->request('POST', "/api/sessions/{$this->sessionId}/contacts/labels", ['jid' => $jid, 'label' => $label]);
    }
    public function groups() { return $this->request('GET', "/api/sessions/{$this->sessionId}/groups"); }

    public function history($limit = 50)
    {
        return $this->request('GET', '/api/sessions/' . $this->sessionId . '/messages/history?limit=' . (int) $limit);
    }

    /**
     * Verifikasi webhook pesan masuk dari gateway.
     * Gateway menandatangani "<timestamp>.<raw body>" dengan
     * WEBHOOK_SECRET; verifikasi harus memakai raw body persis seperti
     * diterima (file_get_contents('php://input')), bukan JSON hasil
     * decode-encode ulang.
     */
    public static function verifyWebhook($rawBody, $signature, $timestamp, $secret)
    {
        if (!$secret || !is_string($signature) || strpos($signature, 'sha256=') !== 0) {
            return false;
        }
        $ts = (int) $timestamp;
        if (!$ts || abs(time() * 1000 - $ts) > 5 * 60 * 1000) {
            return false;
        }
        $expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $rawBody, $secret);
        return hash_equals($expected, $signature);
    }

    private function request($method, $path, $body = null, $auth = true)
    {
        $ch = curl_init($this->baseUrl . $path);
        $headers = ['Accept: application/json'];
        if ($auth) {
            $headers[] = 'Authorization: ApiKey ' . $this->apiKey;
        }
        if ($body !== null) {
            $headers[] = 'Content-Type: application/json';
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
        }
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => $this->timeout,
        ]);
        $raw = curl_exec($ch);
        if ($raw === false) {
            $error = curl_error($ch);
            curl_close($ch);
            throw new WaGatewayException('Tidak bisa menghubungi gateway: ' . $error);
        }
        $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        $data = json_decode($raw, true);
        if ($status < 200 || $status >= 300) {
            $message = isset($data['error']) ? $data['error'] : ('HTTP ' . $status);
            throw new WaGatewayException($message, $status);
        }
        return $data;
    }
}
