const SQL = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(__dirname, '../../database.sqlite')
let db

function loadOrCreate(SQL) {
  if (fs.existsSync(dbPath)) {
    const file = fs.readFileSync(dbPath)
    return new SQL.Database(file)
  }
  return new SQL.Database()
}

function exportToFile() {
  try {
    const data = db.export()
    fs.writeFileSync(dbPath, data)
  } catch (err) {
    console.error('[db] gagal menyimpan database:', err.message)
  }
}

async function init() {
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
      timestamp INTEGER NOT NULL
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

  exportToFile()

  process.on('beforeExit', exportToFile)
  process.on('SIGINT', () => {
    exportToFile()
    process.exit(0)
  })
}

function run(sql, params = []) {
  const stmt = db.prepare(sql)
  const result = stmt.run(params)
  stmt.free()
  exportToFile()
  return result
}

function get(sql, params = []) {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const hasRow = stmt.step()
  if (!hasRow) {
    stmt.free()
    return undefined
  }
  const row = stmt.getAsObject()
  stmt.free()
  exportToFile()
  return row
}

function all(sql, params = []) {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const rows = []
  while (stmt.step()) {
    rows.push(stmt.getAsObject())
  }
  stmt.free()
  exportToFile()
  return rows
}

module.exports = { init, run, get, all }
