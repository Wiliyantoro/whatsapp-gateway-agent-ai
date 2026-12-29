#!/usr/bin/env node
// Backup/restore gateway: database.sqlite + folder sessions/ (kredensial).
// Pakai: node scripts/backup.js           -> backups/<timestamp>/
//        node scripts/backup.js restore backups/<timestamp>
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
function copy(src, dst) {
  if (!fs.existsSync(src)) return
  fs.cpSync(src, dst, { recursive: true })
}
if (process.argv[2] === 'restore') {
  const from = process.argv[3]
  if (!from || !fs.existsSync(from)) { console.error('Folder backup tidak ditemukan'); process.exit(1) }
  copy(path.join(from, 'database.sqlite'), path.join(root, 'database.sqlite'))
  copy(path.join(from, 'sessions'), path.join(root, 'sessions'))
  console.log('Restore selesai. Restart gateway.')
} else {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dst = path.join(root, 'backups', stamp)
  fs.mkdirSync(dst, { recursive: true })
  copy(path.join(root, 'database.sqlite'), path.join(dst, 'database.sqlite'))
  copy(path.join(root, 'sessions'), path.join(dst, 'sessions'))
  console.log(`Backup tersimpan di ${dst} (berisi kredensial sesi, jaga seperti rahasia)`)
}
