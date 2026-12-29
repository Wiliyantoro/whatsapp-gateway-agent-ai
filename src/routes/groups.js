const express = require('express')
const router = express.Router({ mergeParams: true })
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { getSocket } = require('../sessions/manager')
const { normalizeParticipantJid } = require('../utils/jid')

const MAX_PARTICIPANTS = 256

function requireSocket(req, res) {
  const sock = getSocket(req.params.sessionId)
  if (!sock) {
    res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })
    return null
  }
  return sock
}

function parseParticipants(participants, { required = true } = {}) {
  if (participants === undefined && !required) return { jids: [] }
  if (!Array.isArray(participants) || participants.length === 0 || participants.length > MAX_PARTICIPANTS) {
    return { error: `Field "participants" wajib array 1-${MAX_PARTICIPANTS} nomor` }
  }
  const jids = participants.map((p) => normalizeParticipantJid(p))
  if (jids.some((jid) => !jid)) {
    return { error: 'Ada nomor participant yang tidak valid' }
  }
  return { jids }
}

function isGroupJid(value) {
  return typeof value === 'string' && /^\d+(-\d+)?@g\.us$/.test(value)
}

function summarizeGroup(meta) {
  return {
    group_id: meta.id,
    subject: meta.subject || '',
    owner: meta.owner || meta.ownerPn || '',
    created: meta.creation || 0,
    participants: Array.isArray(meta.participants) ? meta.participants.length : 0,
  }
}

// Semua endpoint grup melewati requireOwnedSession: socket WhatsApp sesi
// orang lain tidak boleh bisa dipakai user lain.

// POST /api/sessions/:sessionId/groups — buat grup baru
router.post('/', authenticate, requireOwnedSession, async (req, res) => {
  const { subject, participants } = req.body || {}
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 100) {
    return res.status(400).json({ error: 'Field "subject" wajib teks maksimal 100 karakter' })
  }
  const parsed = parseParticipants(participants, { required: false })
  if (parsed.error) return res.status(400).json({ error: parsed.error })

  const sock = requireSocket(req, res)
  if (!sock) return undefined

  try {
    const group = await sock.groupCreate(subject.trim(), parsed.jids)
    return res.status(201).json({ group_id: group.id, subject: subject.trim(), participants: parsed.jids.length })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal membuat grup' })
  }
})

// GET /api/sessions/:sessionId/groups — daftar grup
router.get('/', authenticate, requireOwnedSession, async (req, res) => {
  const sock = requireSocket(req, res)
  if (!sock) return undefined

  try {
    const groups = (await sock.groupFetchAllParticipating()) || {}
    const list = Object.values(groups).map((meta) => summarizeGroup(meta))
    return res.json(list)
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengambil daftar grup' })
  }
})

// GET /api/sessions/:sessionId/groups/:groupId — info grup
router.get('/:groupId', authenticate, requireOwnedSession, async (req, res) => {
  const { groupId } = req.params
  if (!isGroupJid(groupId)) return res.status(400).json({ error: 'ID grup tidak valid' })

  const sock = requireSocket(req, res)
  if (!sock) return undefined

  try {
    const meta = await sock.groupMetadata(groupId)
    if (!meta) return res.status(404).json({ error: 'Grup tidak ditemukan' })
    const participants = (Array.isArray(meta.participants) ? meta.participants : []).map((p) => ({
      jid: p.id,
      role: p.admin || 'member',
    }))
    return res.json({ ...summarizeGroup(meta), participants })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengambil info grup' })
  }
})

async function updateParticipants(req, res, action) {
  const { groupId } = req.params
  if (!isGroupJid(groupId)) return res.status(400).json({ error: 'ID grup tidak valid' })
  const parsed = parseParticipants((req.body || {}).participants)
  if (parsed.error) return res.status(400).json({ error: parsed.error })

  const sock = requireSocket(req, res)
  if (!sock) return undefined

  try {
    // groupParticipantsUpdate mengembalikan status per participant;
    // status selain "200" (mis. "403" karena privasi) berarti gagal
    // untuk participant itu, bukan sukses untuk semuanya.
    const results = await sock.groupParticipantsUpdate(groupId, parsed.jids, action)
    const mapped = (results || []).map((r) => ({ jid: r.jid, status: String(r.status) }))
    const succeeded = mapped.filter((r) => r.status === '200').length
    return res.json({
      group_id: groupId,
      action,
      succeeded,
      failed: mapped.length - succeeded,
      results: mapped,
    })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal memperbarui participant grup' })
  }
}

// POST /api/sessions/:sessionId/groups/:groupId/participants — tambah participant
router.post('/:groupId/participants', authenticate, requireOwnedSession, (req, res) =>
  updateParticipants(req, res, 'add')
)

// DELETE /api/sessions/:sessionId/groups/:groupId/participants — hapus participant
router.delete('/:groupId/participants', authenticate, requireOwnedSession, (req, res) =>
  updateParticipants(req, res, 'remove')
)

// Promosi/demosi admin, keluar grup, link undangan, subjek/deskripsi.
router.post('/:groupId/promote', authenticate, requireOwnedSession, (req, res) => updateParticipants(req, res, 'promote'))
router.post('/:groupId/demote', authenticate, requireOwnedSession, (req, res) => updateParticipants(req, res, 'demote'))
router.post('/:groupId/leave', authenticate, requireOwnedSession, async (req, res) => {
  if (!isGroupJid(req.params.groupId)) return res.status(400).json({ error: 'ID grup tidak valid' })
  const sock = requireSocket(req, res); if (!sock) return undefined
  try { await sock.groupLeave(req.params.groupId); return res.json({ status: 'left' }) }
  catch (err) { return res.status(500).json({ error: 'Gagal keluar grup' }) }
})
router.get('/:groupId/invite', authenticate, requireOwnedSession, async (req, res) => {
  if (!isGroupJid(req.params.groupId)) return res.status(400).json({ error: 'ID grup tidak valid' })
  const sock = requireSocket(req, res); if (!sock) return undefined
  try {
    const code = await sock.groupInviteCode(req.params.groupId)
    return res.json({ invite_code: code, invite_url: `https://chat.whatsapp.com/${code}` })
  } catch (err) { return res.status(500).json({ error: 'Gagal mengambil link undangan (perlu admin?)' }) }
})
router.post('/:groupId/subject', authenticate, requireOwnedSession, async (req, res) => {
  if (!isGroupJid(req.params.groupId) || typeof req.body?.subject !== 'string' || !req.body.subject.trim()) {
    return res.status(400).json({ error: 'subject wajib' })
  }
  const sock = requireSocket(req, res); if (!sock) return undefined
  try { await sock.groupUpdateSubject(req.params.groupId, req.body.subject.trim()); return res.json({ status: 'ok' }) }
  catch (err) { return res.status(500).json({ error: 'Gagal mengubah subjek grup' }) }
})
router.post('/:groupId/description', authenticate, requireOwnedSession, async (req, res) => {
  if (!isGroupJid(req.params.groupId) || typeof req.body?.description !== 'string') {
    return res.status(400).json({ error: 'description wajib' })
  }
  const sock = requireSocket(req, res); if (!sock) return undefined
  try { await sock.groupUpdateDescription(req.params.groupId, req.body.description); return res.json({ status: 'ok' }) }
  catch (err) { return res.status(500).json({ error: 'Gagal mengubah deskripsi grup' }) }
})

module.exports = router
