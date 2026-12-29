"""Client Python untuk WhatsApp Gateway (stdlib saja, tanpa dependensi).

Salin file ini ke aplikasi Anda. API key hanya boleh dipakai dari sisi
server aplikasi, jangan pernah dikirim ke browser/frontend.

Contoh:
    import os
    from wa_gateway_client import WaGatewayClient

    wa = WaGatewayClient(
        os.environ.get("WA_GATEWAY_URL", "http://127.0.0.1:3000"),
        os.environ["WA_GATEWAY_API_KEY"],
        os.environ["WA_GATEWAY_SESSION_ID"],
    )
    wa.send_text("081234567890", "Halo dari aplikasi kami")
"""
import hashlib
import hmac
import json
import time
import urllib.error
import urllib.request


class WaGatewayError(Exception):
    def __init__(self, message, status=0):
        super().__init__(message)
        self.status = status


class WaGatewayClient:
    def __init__(self, base_url, api_key, session_id, timeout=15):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.session_id = session_id
        self.timeout = timeout

    def health(self):
        return self._request("GET", "/health", auth=False)

    def session_status(self):
        """Detail sesi termasuk status: connected/connecting/disconnected."""
        return self._request("GET", f"/api/sessions/{self.session_id}")

    def send_text(self, to, text):
        """Kirim pesan teks.

        `to` boleh nomor lokal (08...), internasional (628...), atau
        JID penuh (628...@s.whatsapp.net, grup: 123-456@g.us).
        """
        return self._request(
            "POST",
            f"/api/sessions/{self.session_id}/messages",
            {"to": to, "text": text},
        )

    def broadcast(self, recipients, text):
        """Broadcast maks 100 penerima; kegagalan per penerima dilaporkan."""
        return self._request(
            "POST",
            f"/api/sessions/{self.session_id}/messages/broadcast",
            {"sessionId": self.session_id, "recipients": list(recipients), "text": text},
        )

    def history_chat(self, chat_id, limit=50):
        from urllib.parse import quote
        return self._request("GET", f"/api/sessions/{self.session_id}/messages/history?chat_id={quote(chat_id)}&limit={limit}")
    def pull_history(self, chat_id, count=50):
        return self._request("POST", f"/api/sessions/{self.session_id}/history/pull", {"chat_id": chat_id, "count": count})
    def reply_mode(self):
        return self._request("GET", f"/api/sessions/{self.session_id}/reply-mode")
    def set_reply_mode(self, mode):
        return self._request("POST", f"/api/sessions/{self.session_id}/reply-mode", {"mode": mode})
    def reply(self, to, text):
        return self._request("POST", f"/api/sessions/{self.session_id}/reply", {"to": to, "text": text})
    def drafts(self):
        return self._request("GET", f"/api/sessions/{self.session_id}/drafts")
    def approve_draft(self, draft_id):
        return self._request("POST", f"/api/sessions/{self.session_id}/drafts/{draft_id}/approve", {})
    def reject_draft(self, draft_id):
        return self._request("POST", f"/api/sessions/{self.session_id}/drafts/{draft_id}/reject", {})
    def schedule(self, to, text, send_at):
        return self._request("POST", f"/api/sessions/{self.session_id}/schedule", {"to": to, "text": text, "send_at": send_at})
    def sync_contacts(self):
        return self._request("POST", f"/api/sessions/{self.session_id}/contacts/sync", {})
    def label_participant(self, jid, label):
        return self._request("POST", f"/api/sessions/{self.session_id}/contacts/labels", {"jid": jid, "label": label})
    def groups(self):
        return self._request("GET", f"/api/sessions/{self.session_id}/groups")

    def history(self, limit=50):
        return self._request(
            "GET", f"/api/sessions/{self.session_id}/messages/history?limit={int(limit)}"
        )

    @staticmethod
    def verify_webhook(raw_body, signature, timestamp, secret):
        """Verifikasi webhook pesan masuk dari gateway.

        Gateway menandatangani "<timestamp>.<raw body>"; verifikasi
        harus memakai raw body persis seperti diterima.
        """
        if not secret or not isinstance(signature, str) or not signature.startswith("sha256="):
            return False
        try:
            ts = int(timestamp)
        except (TypeError, ValueError):
            return False
        if abs(time.time() * 1000 - ts) > 5 * 60 * 1000:
            return False
        if isinstance(raw_body, str):
            raw_body = raw_body.encode()
        expected = "sha256=" + hmac.new(
            secret.encode(), f"{ts}.".encode() + raw_body, hashlib.sha256
        ).hexdigest()
        return hmac.compare_digest(expected, signature)

    def _request(self, method, path, body=None, auth=True):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base_url + path, data=data, method=method)
        req.add_header("Accept", "application/json")
        if auth:
            req.add_header("Authorization", f"ApiKey {self.api_key}")
        if data:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                message = json.loads(raw or b"{}").get("error", f"HTTP {e.code}")
            except Exception:
                message = f"HTTP {e.code}"
            raise WaGatewayError(message, e.code) from None
        except urllib.error.URLError as e:
            raise WaGatewayError(f"Tidak bisa menghubungi gateway: {e.reason}") from None
