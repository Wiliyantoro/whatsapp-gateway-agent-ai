const express = require('express')
const router = express.Router({ mergeParams: true })
const multer = require('multer')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { sendMediaMessage } = require('../sessions/manager')
const { guardedSend, PolicyError } = require('../sessions/send-policy')
const { normalizeJid } = require('../utils/jid')

// Folder upload di root repo (dua level di atas src/routes/).
const UPLOAD_DIR = path.join(__dirname, '../../uploads')
fs.mkdirSync(UPLOAD_DIR, { recursive: true })

// Ekstensi yang diizinkan beserta MIME yang cocok. Keduanya harus cocok,
// tidak cukup salah satu.
const ALLOWED_TYPES = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
  '.mp4': ['video/mp4'],
  '.mov': ['video/quicktime'],
  '.webm': ['video/webm'],
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`
    cb(null, unique + path.extname(file.originalname).toLowerCase())
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 1 }, // maks 25MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    const allowedMimes = ALLOWED_TYPES[ext]
    if (allowedMimes && allowedMimes.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error('Tipe file tidak didukung'))
    }
  },
})

function uploadSingleFile(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'File terlalu besar (maks 25MB)' : err.message
      return res.status(status).json({ error: message })
    }
    return next()
  })
}

function removeUploadedFile(req) {
  if (!req.file) return
  try {
    fs.unlinkSync(req.file.path)
  } catch (err) {
    // abaikan jika sudah dihapus
  }
}

// POST /api/sessions/:sessionId/messages/media — kirim media (gambar/dokumen/video)
// Urutan middleware penting: autentikasi + cek kepemilikan sesi SEBELUM
// file ditulis ke disk.
router.post('/media', authenticate, requireOwnedSession, uploadSingleFile, async (req, res) => {
  const { sessionId } = req.params
  const { caption } = req.body || {}

  if (!req.file) {
    return res.status(400).json({ error: 'File wajib diupload (field "file")' })
  }
  if (caption !== undefined && (typeof caption !== 'string' || caption.length > 4096)) {
    removeUploadedFile(req)
    return res.status(400).json({ error: 'Field "caption" harus teks maksimal 4096 karakter' })
  }
  const jid = normalizeJid(req.body.to, { allowGroup: true })
  if (!jid) {
    removeUploadedFile(req)
    return res.status(400).json({ error: 'Field "to" bukan nomor/JID WhatsApp yang valid' })
  }

  try {
    const key = req.get('Idempotency-Key') || req.body.idempotency_key
    const result = await guardedSend(
      sessionId, jid, 'media',
      typeof key === 'string' && key.length > 0 && key.length <= 128 ? key : null,
      () => sendMediaMessage(sessionId, jid, req.file.path, req.file.mimetype, caption, req.file.originalname)
    )
    const messageId = result.id
    try {
      db.run(
      `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, timestamp)
       VALUES (?, ?, 'out', ?, ?, ?, ?, ?)`,
        [uuidv4(), sessionId, null, jid, caption || `[Media] ${req.file.originalname}`, messageId, Date.now()]
      )
    } catch (err) {
      console.error('[media] gagal menyimpan riwayat:', err.message)
    }

    return res.json({
      id: messageId,
      to: jid,
      filename: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
      status: 'terkirim',
    })
  } catch (err) {
    if (err instanceof PolicyError) return res.status(err.status).json({ error: err.message, code: err.code })
    return res.status(500).json({ error: 'Gagal mengirim media' })
  } finally {
    removeUploadedFile(req)
  }
})

module.exports = router
