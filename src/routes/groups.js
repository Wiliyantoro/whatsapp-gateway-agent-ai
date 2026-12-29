const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')

// POST /api/sessions/:sessionId/groups — buat grup baru
router.post('/', authenticate, async (req, res) => {
  const { sessionId } = req.params
  const { subject, participants } = req.body

  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  if (!subject) return res.status(400).json({ error: 'Field "subject" wajib diisi' })

  const sock = require('../sessions/manager').getSocket(sessionId)
  if (!sock) return res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })

  try {
    const jids = Array.isArray(participants)
      ? participants.map((p) => (String(p).endsWith('@s.whatsapp.net') ? p : `${String(p).replace(/\D/g, '')}@s.whatsapp.net`))
      : []

    const groupId = await sock.groupCreate(subject, jids)
    return res.json({ group_id: groupId.gid, subject, participants: jids.length })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal membuat grup' })
  }
})

// GET /api/sessions/:sessionId/groups — daftar grup
router.get('/', authenticate, (req, res) => {
  const { sessionId } = req.params
  const sock = require('../sessions/manager').getSocket(sessionId)
  if (!sock) return res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })

  try {
    const groups = sock.groupFetchAllParticipating() || {}
    const list = Object.entries(groups).map(([gid, meta]) => ({
      group_id: gid,
      subject: meta.subject || '',
      owner: meta.owner || '',
      created: meta.creation || 0,
      participants: Object.keys(meta.participants || {}).length,
    }))
    return res.json(list)
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengambil daftar grup' })
  }
})

// GET /api/sessions/:sessionId/groups/:groupId — info grup
router.get('/:groupId', authenticate, (req, res) => {
  const { sessionId, groupId } = req.params
  const sock = require('../sessions/manager').getSocket(sessionId)
  if (!sock) return res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })

  try {
    const meta = sock.groupMetadata(groupId)
    if (!meta) return res.status(404).json({ error: 'Grup tidak ditemukan' })

    const participants = Object.entries(meta.participants || {}).map(([jid, role]) => ({ jid, role }))
    return res.json({
      group_id: meta.id,
      subject: meta.subject || '',
      owner: meta.owner || '',
      created: meta.creation || 0,
      participants,
    })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengambil info grup' })
  }
})

// POST /api/sessions/:sessionId/groups/:groupId/participants — tambah participant
router.post('/:groupId/participants', authenticate, async (req, res) => {
  const { sessionId, groupId } = req.params
  const { participants } = req.body

  const sock = require('../sessions/manager').getSocket(sessionId)
  if (!sock) return res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })
  if (!participants || !Array.isArray(participants) || participants.length === 0) {
    return res.status(400).json({ error: 'Field "participants" (array nomor) wajib diisi' })
  }

  try {
    const jids = participants.map((p) => (String(p).endsWith('@s.whatsapp.net') ? p : `${String(p).replace(/\D/g, '')}@s.whatsapp.net`))
    await sock.groupAdd(groupId, jids)
    return res.json({ group_id: groupId, added: jids.length })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal menambahkan participant' })
  }
})

// DELETE /api/sessions/:sessionId/groups/:groupId/participants — hapus participant
router.delete('/:groupId/participants', authenticate, async (req, res) => {
  const { sessionId, groupId } = req.params
  const { participants } = req.body

  const sock = require('../sessions/manager').getSocket(sessionId)
  if (!sock) return res.status(400).json({ error: 'Sesi WhatsApp belum terhubung' })
  if (!participants || !Array.isArray(participants) || participants.length === 0) {
    return res.status(400).json({ error: 'Field "participants" (array nomor) wajib diisi' })
  }

  try {
    const jids = participants.map((p) => (String(p).endsWith('@s.whatsapp.net') ? p : `${String(p).replace(/\D/g, '')}@s.whatsapp.net`))
    await sock.groupRemove(groupId, jids)
    return res.json({ group_id: groupId, removed: jids.length })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal menghapus participant' })
  }
})

module.exports = router
