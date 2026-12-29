'use strict'
const TYPES = [
  ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
  ['documentMessage', 'document'], ['stickerMessage', 'sticker'],
]
function extractMediaInfo(message) {
  if (!message) return null
  for (const [field, type] of TYPES) {
    const m = message[field]
    if (m) return { type, mime: m.mimetype || null, file_name: m.fileName || null,
      caption: m.caption || '', seconds: m.seconds || null, size: Number(m.fileLength) || null }
  }
  return null
}
function mediaExtension(info) {
  const map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4',
    'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'application/pdf': 'pdf' }
  if (info?.mime && map[info.mime]) return map[info.mime]
  const name = info?.file_name || ''
  const ext = name.includes('.') ? name.split('.').pop().replace(/[^a-z0-9]/gi, '').slice(0, 8) : ''
  return ext || 'bin'
}
module.exports = { extractMediaInfo, mediaExtension }
