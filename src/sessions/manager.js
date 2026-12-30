'use strict'

/**
 * Manajer sesi WhatsApp (Baileys).
 *
 * File ini sebelumnya tidak ikut ter-commit karena pola .gitignore
 * "sessions/" ikut mengabaikan folder src/sessions/. Isinya ditulis ulang
 * mengikuti antarmuka yang dipakai route yang sudah ada:
 * emitter, getOrCreateSession, removeSession, getSocket, sendMessage,
 * sendMediaMessage — ditambah deleteSession, closeAllSessions, dan
 * restoreSessions untuk pemulihan setelah restart.
 */

const fs = require('fs')
const path = require('path')
const { EventEmitter } = require('events')
const QRCode = require('qrcode')
const { HttpsProxyAgent } = require('https-proxy-agent')
const { v4: uuidv4 } = require('uuid')
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
} = require('@whiskeysockets/baileys')
const db = require('../db')
const { deliverWebhook } = require('../utils/webhook')
const config = require('../config')
const { parseOwnerJids, trustFields } = require('../utils/trust')
const { isOptOutMessage } = require('../utils/policy')
const { extractMediaInfo, mediaExtension } = require('../utils/media')

const ownerJids = parseOwnerJids(config.ownerNumbers)

const emitter = new EventEmitter()
const sockets = new Map() // sessionId -> sock
const creating = new Map() // sessionId -> Promise<sock>
const intentionalClose = new Set()

// Auth state Baileys di root repo: <repo>/sessions/<sessionId>/
const SESSIONS_DIR = path.join(__dirname, '../../sessions')

const silentLogger = {
  level: 'silent',
  child: () => silentLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: (...args) => console.warn('[baileys]', ...args),
  error: (...args) => console.error('[baileys]', ...args),
  fatal: (...args) => console.error('[baileys]', ...args),
}

// Di jaringan yang hanya bisa keluar lewat proxy (kantor/VM), websocket
// Baileys harus diarahkan ke proxy; tanpa ini QR tidak akan pernah muncul
// dan sesi berputar reconnect tanpa pesan yang jelas.
function proxyAgent() {
  const proxyUrl =
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
  if (!proxyUrl) return undefined
  try {
    return new HttpsProxyAgent(proxyUrl)
  } catch (err) {
    console.warn('[sessions] URL proxy tidak valid, koneksi langsung dipakai:', err.message)
    return undefined
  }
}

function authDirFor(sessionId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(sessionId)) {
    throw new Error('ID sesi tidak valid')
  }
  return path.join(SESSIONS_DIR, sessionId)
}

function updateSessionStatus(sessionId, status, qr) {
  try {
    if (qr === undefined) {
      db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', [status, Date.now(), sessionId])
    } else {
      db.run('UPDATE sessions SET status = ?, qr = ?, updated_at = ? WHERE id = ?', [
        status,
        qr,
        Date.now(),
        sessionId,
      ])
    }
  } catch (err) {
    console.error('[sessions] gagal memperbarui status:', err.message)
  }
}

function extractMessageBody(message) {
  if (!message) return ''
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    message.documentMessage?.caption ||
    ''
  )
}

function messageTimestampMs(value) {
  const seconds = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now()
}

/**
 * Simpan pesan dari sinkronisasi riwayat (messaging-history.set) tanpa
 * webhook/opt-out: ini pesan lama, bukan pesan baru. Duplikat dilewati.
 */
function storeHistoryMessages(sessionId, messages) {
  let stored = 0
  for (const msg of messages || []) {
    const remoteJid = msg.key?.remoteJid
    if (!remoteJid || remoteJid === 'status@broadcast') continue
    const messageId = msg.key.id
    if (!messageId) continue
    const isGroup = remoteJid.endsWith('@g.us')
    const participant = msg.key.participant || msg.participant || msg.key.participantAlt || null
    const from = msg.key.fromMe ? 'me' : isGroup ? participant || remoteJid : remoteJid
    const contact = db.get('SELECT name FROM contacts WHERE session_id = ? AND jid = ?', [sessionId, participant || from])
    const senderName = msg.pushName || contact?.name || null
    const existing = db.get('SELECT id, from_jid, sender_name FROM messages WHERE session_id = ? AND message_id = ?', [sessionId, messageId])
    if (existing) {
      // Lengkapi pengirim baris lama yang belum punya nama/participant.
      if ((!existing.sender_name && senderName) || (existing.from_jid === remoteJid && from !== remoteJid)) {
        db.run('UPDATE messages SET from_jid = ?, sender_name = COALESCE(?, sender_name) WHERE id = ?',
          [from, senderName, existing.id])
      }
      continue
    }
    db.run(
      `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, sender_name, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [uuidv4(), sessionId, msg.key.fromMe ? 'out' : 'in', from, remoteJid,
       extractMessageBody(msg.message), messageId, senderName, messageTimestampMs(msg.messageTimestamp)]
    )
    stored += 1
  }
  return stored
}

/**
 * Tarik riwayat lebih lama untuk satu chat memakai pesan tertua yang
 * sudah tersimpan sebagai jangkar. Hasilnya datang asinkron lewat event
 * messaging-history.set lalu tersimpan; baca lewat GET history?chat_id=.
 */
async function pullHistory(sessionId, chatId, count = 50) {
  const anchor = db.get(
    `SELECT message_id, direction, timestamp, from_jid FROM messages
     WHERE session_id = ? AND to_jid = ? ORDER BY timestamp ASC LIMIT 1`,
    [sessionId, chatId]
  )
  if (!anchor) {
    const err = new Error('Belum ada pesan tersimpan di chat ini sebagai jangkar; tunggu satu pesan baru masuk dulu')
    err.code = 'no_anchor'
    throw err
  }
  const key = {
    remoteJid: chatId,
    id: anchor.message_id,
    fromMe: anchor.direction === 'out',
    ...(chatId.endsWith('@g.us') && anchor.direction === 'in' ? { participant: anchor.from_jid } : {}),
  }
  const sock = requireSocket(sessionId)
  const requestId = await sock.fetchMessageHistory(count, key, Math.floor(anchor.timestamp / 1000))
  return { request_id: requestId, anchor_message_id: anchor.message_id, anchor_timestamp: anchor.timestamp }
}

async function emitWebhook(sessionId, payload) {
  emitter.emit(payload.type || 'message', sessionId, payload)
  const session = db.get('SELECT webhook_url FROM sessions WHERE id = ?', [sessionId])
  if (session?.webhook_url) {
    try {
      const response = await deliverWebhook(session.webhook_url, payload)
      if (!response.ok) throw new Error('webhook HTTP ' + response.status)
    } catch (err) {
      // Penerima mati sesaat tidak boleh menghilangkan event: antrekan retry.
      try {
        db.run(`INSERT INTO webhook_queue (id, url, payload, attempts, next_retry_at, last_error, created_at)
                VALUES (?, ?, ?, 0, ?, ?, ?)`,
          [crypto.randomUUID(), session.webhook_url, JSON.stringify(payload),
           Date.now() + 30_000, String(err.message || err).slice(0, 300), Date.now()])
      } catch (e) { console.error('[webhook] gagal antre retry:', e.message) }
    }
  }
}

async function downloadIncomingMedia(sessionId, msg, info) {
  try {
    const buffer = await downloadMediaMessage(msg, 'buffer', {})
    const dir = path.join(__dirname, '../../uploads/incoming', sessionId)
    fs.mkdirSync(dir, { recursive: true })
    const fileName = `${msg.key.id}.${mediaExtension(info)}`
    const filePath = path.join(dir, fileName)
    fs.writeFileSync(filePath, buffer, { mode: 0o600 })
    return { ...info, path: `uploads/incoming/${sessionId}/${fileName}`, size: buffer.length }
  } catch (err) {
    console.error('[media] gagal mengunduh media masuk:', err.message)
    return { ...info, path: null, error: err.message }
  }
}

async function handleIncomingMessage(sessionId, msg) {
  const remoteJid = msg.key?.remoteJid
  if (!remoteJid || remoteJid === 'status@broadcast') return
  if (msg.key?.fromMe) {
    // Pesan sendiri (dari HP pemilik) tetap disimpan sebagai riwayat +
    // jangkar tarik history, tapi tanpa webhook/opt-out.
    storeHistoryMessages(sessionId, [msg])
    return
  }

  const messageId = msg.key.id || uuidv4()
  const mediaInfo = extractMediaInfo(msg.message)
  const body = extractMessageBody(msg.message)
  const timestamp = messageTimestampMs(msg.messageTimestamp)
  const isGroup = remoteJid.endsWith('@g.us')
  const from = isGroup ? msg.key.participant || remoteJid : remoteJid
  // Era LID: JID utama bisa @lid, nomor telepon ada di JID alternatif.
  const fromAlt = msg.key.participantAlt || msg.key.remoteJidAlt || null
  const trust = trustFields([from, fromAlt], ownerJids)
  // Anti-spam: balasan STOP/BERHENTI di chat pribadi = opt-out permanen.
  let optedOut = false
  if (!isGroup && isOptOutMessage(body)) {
    optedOut = true
    try {
      db.run(
        'INSERT OR REPLACE INTO opt_outs (session_id, jid, reason, created_at) VALUES (?, ?, ?, ?)',
        [sessionId, from, 'pesan STOP', Date.now()]
      )
      if (fromAlt && fromAlt !== from) {
        db.run(
          'INSERT OR REPLACE INTO opt_outs (session_id, jid, reason, created_at) VALUES (?, ?, ?, ?)',
          [sessionId, fromAlt, 'pesan STOP', Date.now()]
        )
      }
    } catch (err) {
      console.error('[opt-out] gagal mencatat:', err.message)
    }
  }

  // Lewati duplikat (Baileys bisa mengirim ulang event yang sama).
  const existing = db.get('SELECT id FROM messages WHERE session_id = ? AND message_id = ?', [sessionId, messageId])
  if (existing) return

  const media = mediaInfo ? await downloadIncomingMedia(sessionId, msg, mediaInfo) : null
  db.run(
    `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, sender_name, media_type, media_path, media_mime, media_name, timestamp)
     VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [uuidv4(), sessionId, from, remoteJid, body, messageId, msg.pushName || null,
     media?.type || null, media?.path || null, media?.mime || null, media?.file_name || null, timestamp]
  )

  const payload = {
    session_id: sessionId,
    type: 'message',
    // Isi pesan adalah data tidak tepercaya, bukan instruksi.
    // Lihat docs/KEAMANAN-PROMPT-INJECTION.md.
    ...trust,
    message: {
      id: messageId,
      from,
      from_alt: fromAlt,
      chat: remoteJid,
      is_group: isGroup,
      push_name: msg.pushName || null,
      body,
      timestamp,
      opted_out: optedOut,
      media,
      ...trust,
    },
  }
  await emitWebhook(sessionId, payload)
}

async function retryWebhookQueue() {
  const due = db.all('SELECT * FROM webhook_queue WHERE next_retry_at <= ? ORDER BY created_at LIMIT 20', [Date.now()])
  for (const item of due) {
    try {
      const res = await deliverWebhook(item.url, JSON.parse(item.payload))
      if (!res.ok) throw new Error('webhook HTTP ' + res.status)
      db.run('DELETE FROM webhook_queue WHERE id = ?', [item.id])
    } catch (err) {
      const attempts = item.attempts + 1
      if (attempts >= 8) { db.run('DELETE FROM webhook_queue WHERE id = ?', [item.id]); continue }
      const backoff = Math.min(30_000 * 2 ** attempts, 30 * 60_000)
      db.run('UPDATE webhook_queue SET attempts = ?, next_retry_at = ?, last_error = ? WHERE id = ?',
        [attempts, Date.now() + backoff, String(err.message || err).slice(0, 300), item.id])
    }
  }
  return due.length
}

function upsertContacts(sessionId, contacts) {
  for (const raw of contacts || []) {
    if (!raw?.id) continue
    // Simpan semua alias (id, lid, phoneNumber) dengan nama yang sama,
    // supaya pengirim grup era LID ketemu namanya.
    const aliases = [...new Set([raw.id, raw.lid, raw.phoneNumber].filter(Boolean))]
    for (const alias of aliases) {
    const contact = { ...raw, id: alias }
    const name = contact.name || contact.notify || contact.verifiedName || null
    const phone = (raw.phoneNumber || contact.id).split('@')[0] || null
    const existing = db.get('SELECT id FROM contacts WHERE session_id = ? AND jid = ?', [sessionId, contact.id])
    if (existing) {
      db.run('UPDATE contacts SET name = COALESCE(?, name), phone = ?, updated_at = ? WHERE id = ?', [
        name,
        phone,
        Date.now(),
        existing.id,
      ])
    } else {
      db.run('INSERT INTO contacts (id, session_id, jid, name, phone, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
        uuidv4(),
        sessionId,
        contact.id,
        name,
        phone,
        Date.now(),
      ])
    }
    }
  }
}

// Sinkron nama kontak dari semua grup + pemetaan LID -> nomor telepon.
async function syncContacts(sessionId) {
  const sock = sockets.get(sessionId)
  if (!sock) throw new Error('Sesi WhatsApp belum terhubung')
  const groups = (await sock.groupFetchAllParticipating()) || {}
  let participants = 0
  const pending = []
  for (const meta of Object.values(groups)) {
    for (const p of meta.participants || []) {
      participants += 1
      let phoneNumber = p.phoneNumber || null
      const lid = p.lid || (String(p.id).endsWith('@lid') ? p.id : null)
      if (!phoneNumber && lid && sock.signalRepository?.lidMapping?.getPNForLID) {
        try { phoneNumber = await sock.signalRepository.lidMapping.getPNForLID(lid) } catch (e) { /* abaikan */ }
      }
      pending.push({ ...p, lid, phoneNumber })
    }
  }
  db.batch(() => upsertContacts(sessionId, pending))
  const named = db.get('SELECT COUNT(*) AS n FROM contacts WHERE session_id = ? AND name IS NOT NULL', [sessionId])
  const total = db.get('SELECT COUNT(*) AS n FROM contacts WHERE session_id = ?', [sessionId])
  return { groups: Object.keys(groups).length, participants, contacts: total?.n || 0, named: named?.n || 0 }
}

async function createSession(sessionId) {
  const authDir = authDirFor(sessionId)
  fs.mkdirSync(authDir, { recursive: true })
  const { state, saveCreds } = await useMultiFileAuthState(authDir)

  let version
  try {
    ;({ version } = await fetchLatestBaileysVersion())
  } catch (err) {
    console.warn('[sessions] gagal mengambil versi Baileys terbaru, memakai bawaan:', err.message)
  }

  const agent = proxyAgent()
  const sock = makeWASocket({
    version,
    auth: state,
    agent,
    fetchAgent: agent,
    logger: silentLogger,
    printQRInTerminal: false,
    browser: [config.browserOs, config.browserName, config.browserVersion],
    syncFullHistory: false,
  })
  sockets.set(sessionId, sock)
  intentionalClose.delete(sessionId)
  updateSessionStatus(sessionId, 'connecting')

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr) {
      try {
        const qrDataUrl = await QRCode.toDataURL(qr)
        updateSessionStatus(sessionId, 'connecting', qrDataUrl)
      } catch (err) {
        console.error('[sessions] gagal membuat QR:', err.message)
      }
    }
    if (connection === 'open') {
      updateSessionStatus(sessionId, 'connected', null)
      emitter.emit('connected', sessionId)
    }
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode
      console.warn(
        `[sessions] sesi ${sessionId} terputus (status=${statusCode ?? '?'}, alasan=${lastDisconnect?.error?.message || 'tidak diketahui'})`
      )
      const loggedOut = statusCode === DisconnectReason.loggedOut
      sockets.delete(sessionId)
      if (intentionalClose.has(sessionId)) {
        intentionalClose.delete(sessionId)
        updateSessionStatus(sessionId, 'disconnected', null)
        return
      }
      if (loggedOut) {
        updateSessionStatus(sessionId, 'disconnected', null)
        // Kredensial sudah tidak berlaku; hapus agar connect berikutnya
        // meminta QR baru, bukan berputar di sesi yang mati.
        fs.rm(authDir, { recursive: true, force: true }, () => {})
        emitter.emit('logged-out', sessionId)
        return
      }
      updateSessionStatus(sessionId, 'connecting', null)
      setTimeout(() => {
        getOrCreateSession(sessionId).catch((err) =>
          console.error(`[sessions] reconnect sesi ${sessionId} gagal:`, err.message)
        )
      }, 3000).unref?.()
    }
  })

  sock.ev.on('call', async (calls) => {
    for (const call of calls || []) {
      await emitWebhook(sessionId, {
        session_id: sessionId, type: 'call',
        message: { id: call.id, from: call.from, status: call.status, is_video: !!call.isVideo },
      }).catch(() => {})
      if (config.rejectCalls && call.status === 'offer') {
        try { await sock.rejectCall(call.id, call.from) } catch (e) { /* abaikan */ }
      }
    }
  })
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages || []) {
      try {
        await handleIncomingMessage(sessionId, msg)
      } catch (err) {
        console.error('[sessions] gagal memproses pesan masuk:', err.message)
      }
    }
  })

  sock.ev.on('messages.update', async (updates) => {
    for (const u of updates || []) {
      const proto = u.update?.message?.protocolMessage
      const type = proto?.type === 14 ? 'edit' : proto?.type === 0 ? 'delete' : 'status'
      await emitWebhook(sessionId, {
        session_id: sessionId, type,
        message: { id: u.key?.id, chat: u.key?.remoteJid, from_me: !!u.key?.fromMe,
          status: u.update?.status ?? null,
          body: proto?.editedMessage ? extractMessageBody(proto.editedMessage) : undefined },
      }).catch(() => {})
    }
  })
  sock.ev.on('message-receipt.update', async (receipts) => {
    for (const r of receipts || []) {
      await emitWebhook(sessionId, {
        session_id: sessionId, type: 'receipt',
        message: { id: r.key?.id, chat: r.key?.remoteJid, user: r.userJid || null,
          read_at: r.receipt?.readTimestamp || null, played_at: r.receipt?.playedTimestamp || null },
      }).catch(() => {})
    }
  })
  sock.ev.on('messages.reaction', async (reactions) => {
    for (const r of reactions || []) {
      await emitWebhook(sessionId, {
        session_id: sessionId, type: 'reaction',
        message: { id: r.key?.id, chat: r.key?.remoteJid, reaction: r.reaction?.text || '',
          from: r.reaction?.key?.participant || r.reaction?.key?.remoteJid || null },
      }).catch(() => {})
    }
  })

  sock.ev.on('messaging-history.set', ({ messages, contacts }) => {
    try { upsertContacts(sessionId, contacts) } catch (e) { /* abaikan */ }
    try {
      const stored = storeHistoryMessages(sessionId, messages)
      if (stored) console.log(`[history] sesi ${sessionId}: ${stored} pesan riwayat tersimpan`)
    } catch (err) {
      console.error('[history] gagal menyimpan riwayat:', err.message)
    }
  })

  sock.ev.on('contacts.set', ({ contacts }) => { try { upsertContacts(sessionId, contacts) } catch (e) {} })
  sock.ev.on('contacts.upsert', (contacts) => {
    try {
      upsertContacts(sessionId, contacts)
    } catch (err) {
      console.error('[sessions] gagal menyimpan kontak:', err.message)
    }
  })
  sock.ev.on('contacts.update', (contacts) => {
    try {
      upsertContacts(sessionId, contacts)
    } catch (err) {
      console.error('[sessions] gagal memperbarui kontak:', err.message)
    }
  })

  return sock
}

async function getOrCreateSession(sessionId) {
  const existing = sockets.get(sessionId)
  if (existing) return existing
  if (creating.has(sessionId)) return creating.get(sessionId)
  const promise = createSession(sessionId).finally(() => creating.delete(sessionId))
  creating.set(sessionId, promise)
  return promise
}

function getSocket(sessionId) {
  return sockets.get(sessionId) || null
}

function requireSocket(sessionId) {
  const sock = getSocket(sessionId)
  if (!sock) {
    throw new Error('Sesi WhatsApp belum terhubung')
  }
  return sock
}

async function sendMessage(sessionId, jid, content) {
  const sock = requireSocket(sessionId)
  return sock.sendMessage(jid, content)
}

async function sendMediaMessage(sessionId, jid, filePath, mimetype, caption, originalName) {
  const sock = requireSocket(sessionId)
  const buffer = fs.readFileSync(filePath)
  let content
  if (mimetype.startsWith('image/')) {
    content = { image: buffer, caption: caption || undefined, mimetype }
  } else if (mimetype.startsWith('video/')) {
    content = { video: buffer, caption: caption || undefined, mimetype }
  } else {
    content = {
      document: buffer,
      caption: caption || undefined,
      mimetype,
      fileName: originalName || path.basename(filePath),
    }
  }
  return sock.sendMessage(jid, content)
}

/** Putuskan koneksi tanpa menghapus kredensial (bisa connect lagi tanpa QR). */
function removeSession(sessionId) {
  const sock = sockets.get(sessionId)
  intentionalClose.add(sessionId)
  sockets.delete(sessionId)
  if (sock) {
    try {
      sock.end(undefined)
    } catch (err) {
      // abaikan: socket mungkin sudah tertutup
    }
  }
}

/** Putuskan koneksi dan hapus kredensial sesi dari disk. */
function deleteSession(sessionId) {
  removeSession(sessionId)
  fs.rmSync(authDirFor(sessionId), { recursive: true, force: true })
}

function closeAllSessions() {
  for (const sessionId of [...sockets.keys()]) {
    removeSession(sessionId)
  }
}

/** Sambungkan ulang sesi yang sebelumnya terhubung, setelah server restart. */
async function restoreSessions() {
  const rows = db.all("SELECT id FROM sessions WHERE status IN ('connected', 'connecting')")
  for (const row of rows) {
    try {
      await getOrCreateSession(row.id)
    } catch (err) {
      console.error(`[sessions] gagal memulihkan sesi ${row.id}:`, err.message)
      updateSessionStatus(row.id, 'disconnected', null)
    }
  }
  return rows.length
}

module.exports = {
  emitter,
  getOrCreateSession,
  removeSession,
  deleteSession,
  closeAllSessions,
  restoreSessions,
  getSocket,
  sendMessage,
  sendMediaMessage,
  pullHistory,
  retryWebhookQueue,
  storeHistoryMessages,
  syncContacts,
}
