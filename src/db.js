const fs = require('fs')
const path = require('path')

// Database di root repo (satu level di atas src/).
const dbPath = path.join(__dirname, '../database.sqlite')
let db
let shutdownHooksInstalled = false
let batchDepth = 0

function loadOrCreate(SQL) {
  if (fs.existsSync(dbPath)) {
    const file = fs.readFileSync(dbPath)
    return new SQL.Database(file)
  }
  return new SQL.Database()
}

// Tulis atomik: ke file sementara lalu rename, supaya crash di tengah tulis
// tidak merusak database yang sudah ada.
function exportToFile() {
  if (!db || batchDepth > 0) return
  const tmpPath = `${dbPath}.tmp-${process.pid}`
  try {
    const data = db.export()
    fs.writeFileSync(tmpPath, data, { mode: 0o600 })
    fs.renameSync(tmpPath, dbPath)
    try {
      fs.chmodSync(dbPath, 0o600)
    } catch (err) {
      // abaikan di filesystem yang tidak mendukung chmod
    }
  } catch (err) {
    console.error('[db] gagal menyimpan database:', err.message)
    try {
      fs.unlinkSync(tmpPath)
    } catch (e) {
      // abaikan
    }
  }
}

async function init() {
  if (db) return db
  const SQL = await require('sql.js')()
  db = loadOrCreate(SQL)

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      api_key TEXT UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT,
      status TEXT DEFAULT 'disconnected',
      webhook_url TEXT,
      qr TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
      from_jid TEXT,
      to_jid TEXT,
      body TEXT,
      message_id TEXT,
      sender_name TEXT,
      media_type TEXT,
      media_path TEXT,
      media_mime TEXT,
      media_name TEXT,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS send_log (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      to_jid TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('terkirim', 'gagal')),
      message_id TEXT,
      idempotency_key TEXT,
      error TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS opt_outs (
      session_id TEXT NOT NULL,
      jid TEXT NOT NULL,
      reason TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, jid)
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      jid TEXT NOT NULL,
      name TEXT,
      phone TEXT,
      updated_at INTEGER NOT NULL
    );
  `)

  // Index pendukung query per sesi. Index unik dibungkus try/catch karena
  // database lama bisa saja sudah berisi duplikat.
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_messages_session_time ON messages(session_id, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_contacts_session ON contacts(session_id)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_session_jid ON contacts(session_id, jid)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_session_msg ON messages(session_id, message_id)',
    'CREATE INDEX IF NOT EXISTS idx_send_log_session_time ON send_log(session_id, created_at)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_send_log_idempotency ON send_log(session_id, idempotency_key) WHERE idempotency_key IS NOT NULL AND status = \'terkirim\'',
  ]
  for (const sql of indexes) {
    try {
      db.run(sql)
    } catch (err) {
      console.warn('[db] index dilewati:', err.message)
    }
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS reply_modes (session_id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'observe');
    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, to_jid TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, decided_at INTEGER);
    CREATE TABLE IF NOT EXISTS app_keys (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, key_hash TEXT UNIQUE NOT NULL,
      scopes TEXT NOT NULL DEFAULT 'read', created_at INTEGER NOT NULL, revoked_at INTEGER);
    CREATE TABLE IF NOT EXISTS participant_labels (
      session_id TEXT NOT NULL, jid TEXT NOT NULL, label TEXT NOT NULL,
      created_at INTEGER NOT NULL, PRIMARY KEY (session_id, jid));
    CREATE TABLE IF NOT EXISTS webhook_queue (
    id TEXT PRIMARY KEY, url TEXT NOT NULL, payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, next_retry_at INTEGER NOT NULL,
    last_error TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scheduled_messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, to_jid TEXT NOT NULL, body TEXT NOT NULL,
      send_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, sent_at INTEGER, error TEXT);
  `)
  // Migrasi ringan untuk database lama.
  try {
    const cols = db.exec('PRAGMA table_info(messages)')[0]?.values.map((r) => r[1]) || []
    for (const col of ['sender_name', 'media_type', 'media_path', 'media_mime', 'media_name']) {
      if (!cols.includes(col)) db.run(`ALTER TABLE messages ADD COLUMN ${col} TEXT`)
    }
  } catch (err) {
    console.warn('[db] migrasi sender_name dilewati:', err.message)
  }

  exportToFile()

  if (!shutdownHooksInstalled) {
    shutdownHooksInstalled = true
    process.on('beforeExit', exportToFile)
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.on(signal, () => {
        exportToFile()
        process.exit(0)
      })
    }
  }
  return db
}

// Hanya operasi tulis yang mengekspor database ke file. Membaca (get/all)
// tidak lagi menulis ulang seluruh file pada setiap request.
function run(sql, params = []) {
  const stmt = db.prepare(sql)
  try {
    return stmt.run(params)
  } finally {
    stmt.free()
    exportToFile()
  }
}

// Jalankan banyak tulis dengan satu ekspor file di akhir (sinkron kontak
// ribuan baris tidak boleh menulis ulang database tiap baris).
function batch(fn) {
  batchDepth += 1
  try { return fn() } finally { batchDepth -= 1; if (batchDepth === 0) exportToFile() }
}

function get(sql, params = []) {
  const stmt = db.prepare(sql)
  try {
    stmt.bind(params)
    if (!stmt.step()) return undefined
    return stmt.getAsObject()
  } finally {
    stmt.free()
  }
}

function all(sql, params = []) {
  const stmt = db.prepare(sql)
  try {
    stmt.bind(params)
    const rows = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject())
    }
    return rows
  } finally {
    stmt.free()
  }
}

module.exports = { init, run, get, all, batch, exportToFile, dbPath }
