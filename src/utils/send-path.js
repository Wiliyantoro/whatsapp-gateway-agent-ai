'use strict'

/**
 * True bila request adalah aksi kirim pesan yang boleh memakai
 * app key scope "send".
 *
 * Jalur harus digabung dari baseUrl + path: router pesan dipasang
 * di /api/sessions/:sessionId/messages, sehingga di dalam router
 * req.path tinggal "/" untuk POST kirim teks satuan. Mencocokkan
 * pola hanya ke req.path membuat scope send tidak pernah lolos
 * di endpoint itu (403 walau key benar).
 */
function isSendPath(req) {
  const jalur = `${(req && req.baseUrl) || ''}${(req && req.path) || ''}`
  return /\/messages(\/|$)|\/broadcast(\/|$)|\/reply(\/|$)/.test(jalur)
}

module.exports = { isSendPath }
