const DEFAULT_TTL_MS = 5 * 60 * 1000
const MAX_ENTRIES = 512
const RETRY_DELAYS = [1000, 2500]
const stores = new WeakMap()

function isRateOverlimit(err) {
  return err?.data === 429 || err?.output?.statusCode === 429 || err?.message === 'rate-overlimit'
}

function getStore(conn) {
  let store = stores.get(conn)
  if (!store) {
    store = { cache: new Map(), lastKnown: new Map(), inflight: new Map() }
    stores.set(conn, store)
  }
  return store
}

function setBounded(map, key, value) {
  if (map.size >= MAX_ENTRIES && !map.has(key)) map.delete(map.keys().next().value)
  map.set(key, value)
}

export function rememberGroup(conn, jid, metadata, buildExtra) {
  if (!conn || !jid || !metadata?.participants?.length) return null
  const store = getStore(conn)
  const now = Date.now()
  const extra = buildExtra ? buildExtra(metadata) : {}
  const entry = { ts: now, data: metadata, ...extra }
  setBounded(store.cache, jid, entry)
  setBounded(store.lastKnown, jid, entry)
  if (!conn.chats) conn.chats = {}
  if (!conn.chats[jid]) conn.chats[jid] = { id: jid }
  conn.chats[jid].metadata = metadata
  return entry
}

export function invalidateGroup(conn, jid) {
  if (!conn || !jid) return
  const store = stores.get(conn)
  if (store) {
    store.cache.delete(jid)
    store.lastKnown.delete(jid)
  }
  if (conn.chats?.[jid]) delete conn.chats[jid].metadata
}

export function peekGroup(conn, jid, ttlMs = DEFAULT_TTL_MS) {
  if (!conn || !jid) return null
  const store = stores.get(conn)
  if (!store) return null
  const entry = store.cache.get(jid)
  if (!entry) return null
  if (Date.now() - entry.ts > ttlMs) {
    store.cache.delete(jid)
    return null
  }
  return entry
}

export async function getGroup(conn, jid, { fresh = false, ttlMs = DEFAULT_TTL_MS, buildExtra } = {}) {
  if (!conn || !jid?.endsWith('@g.us')) {
    return { data: { participants: [] }, participants: [], lookup: null }
  }
  const store = getStore(conn)
  if (!fresh) {
    const cached = peekGroup(conn, jid, ttlMs)
    if (cached) return cached
  }
  const pending = store.inflight.get(jid)
  if (pending) return pending

  const promise = (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const metadata = await conn.groupMetadata(jid)
        if (metadata?.participants?.length) {
          return rememberGroup(conn, jid, metadata, buildExtra)
        }
        break
      } catch (err) {
        if (!isRateOverlimit(err)) break
        const known = store.lastKnown.get(jid)
        if (known && Date.now() - known.ts <= ttlMs * 2) return known
        const wait = RETRY_DELAYS[attempt]
        if (wait === undefined) break
        await new Promise(r => setTimeout(r, wait))
      }
    }
    const fallback = store.lastKnown.get(jid)
    if (fallback) return fallback
    const stored = conn.chats?.[jid]?.metadata
    if (stored?.participants?.length) return rememberGroup(conn, jid, stored, buildExtra)
    return { data: { id: jid, participants: [] }, participants: [], lookup: null }
  })().finally(() => {
    store.inflight.delete(jid)
  })

  store.inflight.set(jid, promise)
  return promise
}

export function clearGroupStore(conn) {
  const store = stores.get(conn)
  if (!store) return
  store.cache.clear()
  store.lastKnown.clear()
  store.inflight.clear()
}
