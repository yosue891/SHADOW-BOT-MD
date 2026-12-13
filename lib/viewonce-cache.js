const TTL = 45 * 60 * 1000
const MAX = 300
const cache = new Map()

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
}

export function getViewOnce({ chat, id, sender, participant } = {}) {
  if (!id) return null
  prune()
  const tries = [
    viewOnceKey(chat, id),
    viewOnceKey(sender, id),
    viewOnceKey(participant, id)
  ]
  for (const k of tries) {
    const v = cache.get(k)
    if (v && Date.now() - v.ts <= TTL) return v
  }
  for (const [k, v] of cache) {
    if (k.endsWith(`|${id}`) && v && Date.now() - v.ts <= TTL) return v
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
