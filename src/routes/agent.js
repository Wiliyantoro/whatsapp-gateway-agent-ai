'use strict'
// Mode observe/draft/auto, draf persetujuan, kirim terjadwal, dan
// interaksi manusiawi (typing, dibaca, reaksi, edit, hapus, kutip).
const express = require('express')
const router = express.Router({ mergeParams: true })
const { v4: uuidv4 } = require('uuid')
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { getSocket, sendMessage } = require('../sessions/manager')
const { guardedSend, PolicyError } = require('../sessions/send-policy')
const { normalizeJid } = require('../utils/jid')

function modeOf(sessionId) {
  return db.get('SELECT mode FROM reply_modes WHERE session_id = ?', [sessionId])?.mode || 'observe'
}
function policyError(res, err) {
  if (err instanceof PolicyError) return res.status(err.status).json({ error: err.message, code: err.code })
  return res.status(500).json({ error: err.message || 'Gagal' })
}
async function sendText(sessionId, jid, text, quoted) {
  return guardedSend(sessionId, jid, 'text', null, async () => {
    const content = quoted ? { text } : { text }
    const sock = getSocket(sessionId)
    if (!sock) throw new Error('Sesi WhatsApp belum terhubung')
    return sock.sendMessage(jid, content, quoted ? { quoted } : undefined)
  })
}

router.get('/reply-mode', authenticate, requireOwnedSession, (req, res) =>
  res.json({ mode: modeOf(req.params.sessionId) }))
router.post('/reply-mode', authenticate, requireOwnedSession, (req, res) => {
  const mode = req.body?.mode
  if (!['observe', 'draft', 'auto'].includes(mode)) {
    return res.status(400).json({ error: 'mode harus observe, draft, atau auto' })
  }
  db.run('INSERT OR REPLACE INTO reply_modes (session_id, mode) VALUES (?, ?)', [req.params.sessionId, mode])
  return res.json({ mode })
})

// Balasan agent tunduk mode: observe menolak, draft menunggu persetujuan,
// auto langsung kirim (tetap lewat pagar anti-ban).
router.post('/reply', authenticate, requireOwnedSession, async (req, res) => {
  const jid = normalizeJid(req.body?.to) || (/@(g\.us|lid)$/.test(req.body?.to || '') ? req.body.to : null)
  const text = req.body?.text
  if (!jid || typeof text !== 'string' || !text || text.length > 4096) {
    return res.status(400).json({ error: 'Field "to" dan "text" wajib valid' })
  }
  const mode = modeOf(req.params.sessionId)
  if (mode === 'observe') return res.status(403).json({ error: 'Mode observe: agent tidak boleh membalas', code: 'observe' })
  if (mode === 'draft') {
    const id = uuidv4()
    db.run('INSERT INTO drafts (id, session_id, to_jid, body, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, req.params.sessionId, jid, text, Date.now()])
    return res.status(201).json({ status: 'draft', draft_id: id })
  }
  try {
    const r = await sendText(req.params.sessionId, jid, text)
    return res.json({ status: 'terkirim', id: r.id })
  } catch (err) { return policyError(res, err) }
})

router.get('/drafts', authenticate, requireOwnedSession, (req, res) =>
  res.json(db.all('SELECT * FROM drafts WHERE session_id = ? ORDER BY created_at DESC LIMIT 100', [req.params.sessionId])))
router.post('/drafts/:draftId/approve', authenticate, requireOwnedSession, async (req, res) => {
  const draft = db.get('SELECT * FROM drafts WHERE id = ? AND session_id = ? AND status = ?',
    [req.params.draftId, req.params.sessionId, 'pending'])
  if (!draft) return res.status(404).json({ error: 'Draf pending tidak ditemukan' })
  try {
    const r = await sendText(req.params.sessionId, draft.to_jid, draft.body)
    db.run('UPDATE drafts SET status = ?, decided_at = ? WHERE id = ?', ['approved', Date.now(), draft.id])
    return res.json({ status: 'terkirim', id: r.id })
  } catch (err) { return policyError(res, err) }
})
router.post('/drafts/:draftId/reject', authenticate, requireOwnedSession, (req, res) => {
  db.run('UPDATE drafts SET status = ?, decided_at = ? WHERE id = ? AND session_id = ? AND status = ?',
    ['rejected', Date.now(), req.params.draftId, req.params.sessionId, 'pending'])
  return res.json({ status: 'rejected' })
})

// Kirim terjadwal: worker di index.js memeriksa tiap 30 detik.
router.post('/schedule', authenticate, requireOwnedSession, (req, res) => {
  const jid = normalizeJid(req.body?.to) || (/@(g\.us|lid)$/.test(req.body?.to || '') ? req.body.to : null)
  const text = req.body?.text
  const sendAt = Number(req.body?.send_at)
  if (!jid || typeof text !== 'string' || !text || !Number.isFinite(sendAt) || sendAt < Date.now() - 60000) {
    return res.status(400).json({ error: 'Field "to", "text", dan "send_at" (epoch ms mendatang) wajib valid' })
  }
  const id = uuidv4()
  db.run('INSERT INTO scheduled_messages (id, session_id, to_jid, body, send_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, req.params.sessionId, jid, text, sendAt, Date.now()])
  return res.status(201).json({ id, status: 'pending', send_at: sendAt })
})
router.get('/schedule', authenticate, requireOwnedSession, (req, res) =>
  res.json(db.all('SELECT * FROM scheduled_messages WHERE session_id = ? ORDER BY send_at DESC LIMIT 100', [req.params.sessionId])))
router.delete('/schedule/:id', authenticate, requireOwnedSession, (req, res) => {
  db.run('UPDATE scheduled_messages SET status = ? WHERE id = ? AND session_id = ? AND status = ?',
    ['cancelled', req.params.id, req.params.sessionId, 'pending'])
  return res.json({ status: 'cancelled' })
})

// Interaksi manusiawi.
function sockOr400(req, res) {
  const sock = getSocket(req.params.sessionId)
  if (!sock) res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })
  return sock
}
router.post('/typing', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const jid = normalizeJid(req.body?.to) || (/@(g\.us|lid)$/.test(req.body?.to || '') ? req.body.to : null)
  if (!jid) return res.status(400).json({ error: 'Field "to" wajib valid' })
  await sock.sendPresenceUpdate(req.body?.state === 'paused' ? 'paused' : 'composing', jid)
  return res.json({ status: 'ok' })
})
router.post('/read', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, message_id, participant } = req.body || {}
  if (!chat_id || !message_id) return res.status(400).json({ error: 'chat_id dan message_id wajib' })
  await sock.readMessages([{ remoteJid: chat_id, id: message_id, participant }])
  return res.json({ status: 'ok' })
})
router.post('/react', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, message_id, emoji, participant } = req.body || {}
  if (!chat_id || !message_id || typeof emoji !== 'string') return res.status(400).json({ error: 'chat_id, message_id, emoji wajib' })
  await sock.sendMessage(chat_id, { react: { text: emoji, key: { remoteJid: chat_id, id: message_id, participant } } })
  return res.json({ status: 'ok' })
})
router.post('/edit', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, message_id, text } = req.body || {}
  if (!chat_id || !message_id || !text) return res.status(400).json({ error: 'chat_id, message_id, text wajib' })
  await sock.sendMessage(chat_id, { text, edit: { remoteJid: chat_id, id: message_id, fromMe: true } })
  return res.json({ status: 'ok' })
})
// Hapus untuk semua orang (revoke): hanya pesan sendiri.
router.post('/delete-message', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, message_id } = req.body || {}
  if (!chat_id || !message_id) return res.status(400).json({ error: 'chat_id dan message_id wajib' })
  await sock.sendMessage(chat_id, { delete: { remoteJid: chat_id, id: message_id, fromMe: true } })
  return res.json({ status: 'ok' })
})
// Hapus untuk diri sendiri saja: pesan hilang dari akun ini, orang lain tetap melihat.
router.post('/delete-for-me', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, message_id, participant, from_me, timestamp } = req.body || {}
  if (!chat_id || !message_id) return res.status(400).json({ error: 'chat_id dan message_id wajib' })
  await sock.chatModify({
    deleteForMe: {
      deleteMedia: true,
      key: { remoteJid: chat_id, id: message_id, participant, fromMe: !!from_me },
      timestamp: Number(timestamp) || Math.floor(Date.now() / 1000),
    },
  }, chat_id)
  return res.json({ status: 'ok', scope: 'diri-sendiri' })
})
router.post('/quote', authenticate, requireOwnedSession, async (req, res) => {
  const { to, text, quoted_id, quoted_body, quoted_from } = req.body || {}
  const jid = normalizeJid(to) || (/@(g\.us|lid)$/.test(to || '') ? to : null)
  if (!jid || !text || !quoted_id) return res.status(400).json({ error: 'to, text, quoted_id wajib' })
  const quoted = { key: { remoteJid: jid, id: quoted_id, participant: quoted_from, fromMe: false },
    message: { conversation: quoted_body || '' } }
  try {
    const r = await sendText(req.params.sessionId, jid, text, quoted)
    return res.json({ status: 'terkirim', id: r.id })
  } catch (err) { return policyError(res, err) }
})


// Aksi chat seperti WhatsApp Web: arsip, pin, bisu, tandai dibaca, bintang.
function lastMessages(sessionId, chatId) {
  const row = db.get(
    'SELECT message_id, timestamp, direction FROM messages WHERE session_id = ? AND to_jid = ? ORDER BY timestamp DESC LIMIT 1',
    [sessionId, chatId])
  if (!row?.message_id) return []
  return [{ key: { remoteJid: chatId, id: row.message_id, fromMe: row.direction === 'out' },
    messageTimestamp: Math.floor(row.timestamp / 1000) }]
}
router.post('/chat-action', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { chat_id, action, value } = req.body || {}
  if (!chat_id || !['archive', 'unarchive', 'pin', 'unpin', 'mute', 'unmute', 'mark-read', 'mark-unread', 'star', 'unstar', 'clear'].includes(action)) {
    return res.status(400).json({ error: 'chat_id dan action valid wajib' })
  }
  const last = lastMessages(req.params.sessionId, chat_id)
  const mods = {
    archive: { archive: true, lastMessages: last },
    unarchive: { archive: false, lastMessages: last },
    pin: { pin: true }, unpin: { pin: false },
    mute: { mute: Number(value) || 8 * 60 * 60 * 1000 }, unmute: { mute: null },
    'mark-read': { markRead: true, lastMessages: last },
    'mark-unread': { markRead: false, lastMessages: last },
    star: { star: { messages: last.map((m) => ({ id: m.key.id, fromMe: m.key.fromMe })), star: true } },
    unstar: { star: { messages: last.map((m) => ({ id: m.key.id, fromMe: m.key.fromMe })), star: false } },
    clear: { clear: true, lastMessages: last },
  }
  await sock.chatModify(mods[action], chat_id)
  return res.json({ status: 'ok', action })
})

// Presence online/offline akun.
router.post('/presence', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const state = req.body?.state
  if (!['available', 'unavailable'].includes(state)) {
    return res.status(400).json({ error: 'state harus available atau unavailable' })
  }
  await sock.sendPresenceUpdate(state)
  return res.json({ status: 'ok', state })
})

// Posting status WhatsApp (teks) ke status@broadcast.
router.post('/status', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const text = req.body?.text
  if (typeof text !== 'string' || !text || text.length > 700) {
    return res.status(400).json({ error: 'text wajib, maks 700 karakter' })
  }
  const sent = await sock.sendMessage('status@broadcast', { text },
    { statusJidList: Array.isArray(req.body?.to) ? req.body.to : undefined })
  return res.json({ status: 'terkirim', id: sent?.key?.id || null })
})

// Saluran/newsletter: info, ikuti, berhenti, buat.
router.get('/newsletter/:jid', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const meta = await sock.newsletterMetadata('jid', req.params.jid)
  return res.json(meta || { error: 'tidak ditemukan' })
})
router.post('/newsletter/:jid/follow', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  await sock.newsletterFollow(req.params.jid)
  return res.json({ status: 'following' })
})
router.post('/newsletter/:jid/unfollow', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  await sock.newsletterUnfollow(req.params.jid)
  return res.json({ status: 'unfollowed' })
})
router.post('/newsletter', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  if (!req.body?.name) return res.status(400).json({ error: 'name wajib' })
  const meta = await sock.newsletterCreate(req.body.name, req.body.description)
  return res.status(201).json(meta)
})


// Kirim tipe lengkap: lokasi, kontak, polling, stiker/voice via URL media.
router.post('/send-typed', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { to, type } = req.body || {}
  if (!to || !type) return res.status(400).json({ error: 'to dan type wajib' })
  const content = {
    location: () => ({ location: { degreesLatitude: Number(req.body.lat), degreesLongitude: Number(req.body.lng), name: req.body.name } }),
    contact: () => ({ contacts: { displayName: req.body.name, contacts: [{ vcard: `BEGIN:VCARD\nVERSION:3.0\nFN:${req.body.name}\nTEL;type=CELL:${req.body.phone}\nEND:VCARD` }] } }),
    poll: () => ({ poll: { name: req.body.name, values: req.body.values || [], selectableCount: Number(req.body.selectable) || 1 } }),
    sticker: () => ({ sticker: { url: req.body.url } }),
    voice: () => ({ audio: { url: req.body.url }, mimetype: 'audio/ogg; codecs=opus', ptt: true }),
  }[type]
  if (!content) return res.status(400).json({ error: 'type harus location/contact/poll/sticker/voice' })
  const sent = await sock.sendMessage(to, content())
  return res.json({ status: 'terkirim', id: sent?.key?.id || null })
})

// Profil, privasi, blokir.
router.post('/profile/name', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  if (!req.body?.name) return res.status(400).json({ error: 'name wajib' })
  await sock.updateProfileName(req.body.name)
  return res.json({ status: 'ok' })
})
router.post('/profile/privacy', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { kind, value } = req.body || {}
  const fns = { last_seen: 'updateLastSeenPrivacy', online: 'updateOnlinePrivacy',
    profile_picture: 'updateProfilePicturePrivacy', status: 'updateStatusPrivacy',
    read_receipts: 'updateReadReceiptsPrivacy', groups: 'updateGroupsAddPrivacy' }
  if (!fns[kind] || !value) return res.status(400).json({ error: 'kind/value tidak valid' })
  await sock[fns[kind]](value)
  return res.json({ status: 'ok', kind, value })
})
router.post('/block', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const { jid, action } = req.body || {}
  if (!jid || !['block', 'unblock'].includes(action)) return res.status(400).json({ error: 'jid dan action block/unblock wajib' })
  await sock.updateBlockStatus(jid, action)
  return res.json({ status: 'ok', action })
})

// Gabung grup lewat tautan undangan + pesan menghilang grup.
router.post('/groups/join', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const code = String(req.body?.invite || '').split('/').pop()
  if (!code) return res.status(400).json({ error: 'invite wajib' })
  const jid = await sock.groupAcceptInvite(code)
  return res.json({ status: 'joined', group_id: jid })
})
router.post('/groups/:groupId/ephemeral', authenticate, requireOwnedSession, async (req, res) => {
  const sock = sockOr400(req, res); if (!sock) return undefined
  const seconds = Number(req.body?.seconds) || 0
  await sock.groupToggleEphemeral(req.params.groupId, seconds)
  return res.json({ status: 'ok', seconds })
})

// Metrik sesi untuk dashboard/alert.
router.get('/metrics', authenticate, requireOwnedSession, (req, res) => {
  const sid = req.params.sessionId
  const one = (sql) => db.get(sql, [sid])?.n || 0
  return res.json({
    messages_total: one('SELECT COUNT(*) n FROM messages WHERE session_id = ?'),
    messages_in: one("SELECT COUNT(*) n FROM messages WHERE session_id = ? AND direction = 'in'"),
    messages_out: one("SELECT COUNT(*) n FROM messages WHERE session_id = ? AND direction = 'out'"),
    drafts_pending: one("SELECT COUNT(*) n FROM drafts WHERE session_id = ? AND status = 'pending'"),
    scheduled_pending: one("SELECT COUNT(*) n FROM scheduled_messages WHERE session_id = ? AND status = 'pending'"),
    webhook_queue: db.get('SELECT COUNT(*) n FROM webhook_queue')?.n || 0,
    contacts: one('SELECT COUNT(*) n FROM contacts WHERE session_id = ?'),
  })
})

module.exports = router
