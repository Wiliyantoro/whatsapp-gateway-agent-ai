#!/usr/bin/env node
/**
 * agent-connect.js — helper untuk agent AI (Hermes, Muse, dll) yang
 * menjalankan gateway ini atas nama pemiliknya.
 *
 * Tugas script ini:
 *   1. Login (atau register user pertama bila belum ada).
 *   2. Pakai ulang sesi dari file state, atau buat sesi baru.
 *   3. Connect sesi, simpan QR code sebagai file PNG.
 *   4. Tunggu sampai pemilik scan QR dan sesi berstatus "connected".
 *
 * Agent kemudian menunjukkan file QR itu HANYA kepada pemilik akun
 * WhatsApp-nya (mis. sebagai lampiran gambar di chat pribadi), lalu
 * menunggu script ini selesai. QR adalah kunci masuk akun: jangan
 * pernah meneruskannya ke orang lain atau ke grup.
 *
 * Environment:
 *   WA_GATEWAY_URL         default http://127.0.0.1:3000
 *   WA_GATEWAY_USERNAME    wajib
 *   WA_GATEWAY_PASSWORD    wajib
 *   WA_SESSION_NAME        default "Utama"
 *   WA_QR_PATH             default ./qr.png
 *   WA_STATE_PATH          default ./.agent-state.json
 *   WA_CONNECT_TIMEOUT_MS  default 180000 (3 menit untuk scan)
 *   WA_PAIRING_PHONE       opsional; bila diisi, minta pairing code 8 digit
 *                          untuk nomor ini sebagai alternatif scan QR
 *
 * Kode keluar: 0 = connected, 2 = QR tersimpan tapi belum ter-scan
 * sampai timeout (jalankan lagi untuk QR baru), 1 = error lain.
 *
 * File state menyimpan sessionId dan API key (bila baru register).
 * Perlakukan seperti rahasia: jangan commit, jangan tampilkan ke publik.
 */
const fs = require('fs')
const path = require('path')

const BASE = (process.env.WA_GATEWAY_URL || 'http://127.0.0.1:3000').replace(/\/$/, '')
const USERNAME = process.env.WA_GATEWAY_USERNAME
const PASSWORD = process.env.WA_GATEWAY_PASSWORD
const SESSION_NAME = process.env.WA_SESSION_NAME || 'Utama'
const QR_PATH = path.resolve(process.env.WA_QR_PATH || 'qr.png')
const STATE_PATH = path.resolve(process.env.WA_STATE_PATH || '.agent-state.json')
const TIMEOUT_MS = Number(process.env.WA_CONNECT_TIMEOUT_MS || 180000)
const PAIRING_PHONE = process.env.WA_PAIRING_PHONE || ''

if (!USERNAME || !PASSWORD) {
  console.error('WA_GATEWAY_USERNAME dan WA_GATEWAY_PASSWORD wajib diisi.')
  process.exit(1)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function api(method, route, { token, body } = {}) {
  const res = await fetch(BASE + route, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
}

async function main() {
  const state = loadState()

  // 1. Login; bila user belum ada, register (hanya user pertama yang
  //    diterima secara default) lalu login.
  let login = await api('POST', '/api/auth/login', { body: { username: USERNAME, password: PASSWORD } })
  if (login.status !== 200) {
    const register = await api('POST', '/api/auth/register', { body: { username: USERNAME, password: PASSWORD } })
    if (register.status === 201) {
      state.apiKey = register.data.api_key
      console.log('User baru terdaftar. API key tersimpan di file state (tampil sekali, jaga kerahasiaannya).')
    }
    login = await api('POST', '/api/auth/login', { body: { username: USERNAME, password: PASSWORD } })
    if (login.status !== 200) {
      throw new Error(`Login gagal (HTTP ${login.status}): ${login.data.error || 'periksa username/password'}`)
    }
  }
  const token = login.data.token

  // 2. Pakai ulang sesi lama bila masih ada, selain itu buat baru.
  let sessionId = state.sessionId
  if (sessionId) {
    const existing = await api('GET', `/api/sessions/${sessionId}`, { token })
    if (existing.status !== 200) sessionId = null
    else if (existing.data.status === 'connected') {
      console.log(`SESSION_ID=${sessionId}`)
      console.log('STATUS=connected (sudah terhubung, tidak perlu scan)')
      saveState({ ...state, sessionId })
      return
    }
  }
  if (!sessionId) {
    const created = await api('POST', '/api/sessions', { token, body: { name: SESSION_NAME } })
    if (created.status !== 201) {
      throw new Error(`Buat sesi gagal (HTTP ${created.status}): ${created.data.error || ''}`)
    }
    sessionId = created.data.id
  }
  saveState({ ...state, sessionId })
  console.log(`SESSION_ID=${sessionId}`)

  // 3. Connect dan simpan QR sebagai PNG untuk ditunjukkan ke pemilik.
  const connect = await api('POST', `/api/sessions/${sessionId}/connect`, { token, body: {} })
  if (connect.status !== 200) {
    throw new Error(`Connect gagal (HTTP ${connect.status}): ${connect.data.error || ''}`)
  }
  if (connect.data.status === 'connected') {
    console.log('STATUS=connected')
    return
  }

  if (PAIRING_PHONE) {
    // Beri socket waktu membuka koneksi sebelum minta pairing code.
    await sleep(3000)
    const pairing = await api('POST', `/api/sessions/${sessionId}/pairing-code`, { token, body: { phone: PAIRING_PHONE } })
    if (pairing.status === 200 && pairing.data.code) {
      console.log(`PAIRING_CODE=${pairing.data.code}`)
      console.log('Sampaikan kode ini hanya kepada pemilik nomornya (WhatsApp > Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon saja).')
    } else {
      console.log(`Pairing code gagal (HTTP ${pairing.status}): ${pairing.data.error || ''} — lanjut mode QR.`)
    }
  }

  const deadline = Date.now() + TIMEOUT_MS
  let qrSaved = false
  let lastQr = null
  while (Date.now() < deadline) {
    const { data } = await api('GET', `/api/sessions/${sessionId}/qr`, { token })
    if (data.status === 'connected') {
      console.log('STATUS=connected')
      return
    }
    if (data.qr && data.qr !== lastQr) {
      lastQr = data.qr
      fs.writeFileSync(QR_PATH, Buffer.from(data.qr.split(',')[1], 'base64'), { mode: 0o600 })
      qrSaved = true
      console.log(`QR_PATH=${QR_PATH}`)
      console.log('Tunjukkan QR ini hanya kepada pemilik akun untuk di-scan (WhatsApp > Perangkat tertaut > Tautkan perangkat).')
    }
    await sleep(1500)
  }

  console.log(qrSaved ? 'STATUS=timeout (QR tersimpan tapi belum ter-scan; jalankan lagi untuk QR baru)' : 'STATUS=timeout (QR tidak muncul; periksa koneksi/proxy server)')
  process.exitCode = 2
}

main().catch((err) => {
  console.error('Error:', err.message)
  process.exitCode = 1
})
