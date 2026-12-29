const express = require('express')
const router = express.Router({ mergeParams: true })
const multer = require('multer')
const path = require('path')
const fs = require('fs')
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { sendMediaMessage } = require('../sessions/manager')

const UPLOAD_DIR = path.join(__dirname, '../../../uploads')
fs.mkdirSync(UPLOAD_DIR, { recursive: true })

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9)
    cb(null, unique + path.extname(file.originalname))
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // maks 25MB
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|webp|pdf|doc|docx|xls|xlsx|zip|mp4|mov|webm/
    const ext = path.extname(file.originalname).toLowerCase()
    const mime = file.mimetype
    if (allowed.test(ext) || allowed.test(mime.split('/')[1] || '')) {
      cb(null, true)
    } else {
      cb(new Error('Tipe file tidak didukung'))
    }
  },
})

// POST /api/sessions/:sessionId/messages/media — kirim media (gambar/dokumen/video)
router.post('/media', authenticate, upload.single('file'), async (req, res) => {
  const { sessionId } = req.params
  const { caption } = req.body

  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) {
    if (req.file) fs.unlinkSync(req.file.path)
    return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  }
  if (!req.file) {
    return res.status(400).json({ error: 'File wajib diupload (field "file")' })
  }

  try {
    const jid = String(req.body.to || '').replace(/\D/g, '')
    if (!jid) {
      fs.unlinkSync(req.file.path)
      return res.status(400).json({ error: 'Field "to" (nomor tujuan) wajib diisi' })
    }
    const fullJid = jid.endsWith('@s.whatsapp.net') ? jid : `${jid}@s.whatsapp.net`

    const response = await sendMediaMessage(sessionId, fullJid, req.file.path, req.file.mimetype, caption)

    // Hapus file setelah berhasil dikirim
    try {
      fs.unlinkSync(req.file.path)
    } catch (err) {
      // abaikan jika sudah dihapus
    }

    const messageId = response.key.id
    const now = Date.now()
    db.run(
      `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, timestamp)
       VALUES (?, ?, 'out', ?, ?, ?, ?, ?)`,
      [messageId, sessionId, null, fullJid, caption || `[Media] ${req.file.originalname}`, messageId, now]
    )

    return res.json({
      id: messageId,
      to: fullJid,
      filename: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
      status: 'terkirim',
    })
  } catch (err) {
    try {
      fs.unlinkSync(req.file.path)
    } catch (e) {
      // abaikan
    }
    return res.status(500).json({ error: 'Gagal mengirim media' })
  }
})

module.exports = router
