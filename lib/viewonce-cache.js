import { downloadContentFromMessage } from '@whiskeysockets/baileys'

const TTL = 45 * 60 * 1000
const MAX = 300
const cache = new Map()
const lastByChat = new Map()

export function viewOnceKey(jid, id) {
  return `${String(jid || '')}|${String(id || '')}`
}

function prune() {
  const now = Date.now()
  for (const [k, v] of cache) {
    if (!v || now - v.ts > TTL) cache.delete(k)
  }
  while (cache.size > MAX) {
    const first = cache.keys().next().value
    cache.delete(first)
  }
}

export function putViewOnce(entry) {
  if (!entry?.id || !entry.buffer) return
  prune()
  const rec = { ...entry, ts: Date.now() }
  const keys = [
    viewOnceKey(entry.chat, entry.id),
    viewOnceKey(entry.sender, entry.id),
    viewOnceKey(entry.participant, entry.id)
  ].filter((k) => k && !k.startsWith('|') && !k.endsWith('|'))
  for (const k of keys) cache.set(k, rec)
  if (entry.chat) lastByChat.set(entry.chat, rec)
}

export function getViewOnce({ chat, id, sender, participant } = {}) {
  prune()
  if (id) {
    const tries = [
      viewOnceKey(chat, id),
      viewOnceKey(sender, id),
      viewOnceKey(participant, id)
    ]
    for (const k of tries) {
      const v = cache.get(k)
      if (v && Date.now() - v.ts <= TTL) return v
    }
    const sid = String(id)
    for (const [k, v] of cache) {
      if (k.endsWith(`|${sid}`) && v && Date.now() - v.ts <= TTL) return v
    }
  }
  if (chat) {
    const last = lastByChat.get(chat)
    if (last && Date.now() - last.ts <= TTL) return last
  }
  return null
}

export function getViewOnceMessage(key) {
  if (!key?.id) return null
  const hit = getViewOnce({
    chat: key.remoteJid,
    id: key.id,
    participant: key.participant
  })
  return hit?.rawMessage || null
}

function unwrapMessage(message) {
  let m = message
  for (let i = 0; i < 10 && m; i++) {
    if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue }
    if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue }
    if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue }
    if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue }
    if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue }
    break
  }
  return m
}

function extractMedia(inner) {
  if (!inner || typeof inner !== 'object') return null
  const map = [
    ['imageMessage', 'image'],
    ['videoMessage', 'video'],
    ['audioMessage', 'audio'],
    ['documentMessage', 'document'],
    ['stickerMessage', 'sticker']
  ]
  for (const [k, type] of map) {
    if (inner[k]) return { type, node: inner[k], key: k }
  }
  return null
}

export function isRawViewOnce(raw) {
  const msg = raw?.message
  if (!msg) return false
  if (msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension) return true
  const inner = unwrapMessage(msg)
  if (!inner) return false
  for (const k of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage']) {
    if (inner[k]?.viewOnce) return true
  }
  return false
}

async function downloadNode(node, type) {
  const stream = await downloadContentFromMessage(node, type === 'sticker' ? 'image' : type)
  const chunks = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

export async function ingestRawViewOnce(conn, raw) {
  try {
    if (!raw?.message || !raw?.key?.id) return
    if (!isRawViewOnce(raw)) return

    const inner = unwrapMessage(raw.message)
    const media = extractMedia(inner)
    if (!media?.node) return

    let buffer = null
    try {
      buffer = await downloadNode(media.node, media.type)
    } catch {
      try {
        if (typeof conn?.downloadM === 'function') {
          buffer = await conn.downloadM(media.node, media.type)
        }
      } catch {}
    }
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 32) return

    const chat = raw.key.remoteJid
    const participant = raw.key.participant || raw.participant || raw.key.remoteJid
    putViewOnce({
      id: raw.key.id,
      chat,
      sender: participant,
      participant,
      buffer,
      type: media.type === 'sticker' ? 'image' : media.type,
      mimetype: media.node.mimetype || '',
      caption: media.node.caption || '',
      fileName: media.node.fileName || '',
      ptt: Boolean(media.node.ptt),
      rawMessage: inner
    })
  } catch (e) {
    console.warn('[viewonce ingest]', e?.message || e)
  }
}
