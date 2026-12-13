function cache() {
  return global.__shadowNameCache || (global.__shadowNameCache = new Map())
}

export function limpiaNombre(n) {
  let s = String(n || '').trim()
  s = s.replace(/^~+\s*/, '').replace(/^@+/, '')
  if (s.includes('@') && !s.startsWith('@')) s = s.split('@')[0]
  else if (s.startsWith('@')) s = s.slice(1).split('@')[0]
  return s.trim()
}

export function nombreFeo(n) {
  const s = limpiaNombre(n)
  if (!s) return true
  const d = s.replace(/\D/g, '')
  const compact = s.replace(/[\s+\-()]/g, '')
  if (d.length >= 6 && d === compact) return true
  if (/^\+?\d[\d\s\-()]{6,}$/.test(s)) return true
  return false
}

function keysDe(jid) {
  const n = String(jid || '').trim()
  const d = n.split('@')[0].split(':')[0].replace(/\D/g, '')
  const out = [n]
  if (d) {
    out.push(d, `${d}@s.whatsapp.net`, `${d}@lid`)
  }
  return out
}

export function rememberName(jid, name) {
  const limpio = limpiaNombre(name)
  if (!jid || !limpio || nombreFeo(limpio)) return
  const c = cache()
  for (const k of keysDe(jid)) c.set(k, limpio)
  try {
    if (!global.db?.data?.users) return
    for (const k of keysDe(jid)) {
      if (!k.includes('@')) continue
      if (!global.db.data.users[k]) continue
      if (nombreFeo(global.db.data.users[k].name)) global.db.data.users[k].name = limpio
      else if (!global.db.data.users[k].name) global.db.data.users[k].name = limpio
    }
  } catch {}
}

export function nombreCacheado(jid) {
  const c = cache()
  for (const k of keysDe(jid)) {
    const n = c.get(k)
    if (n && !nombreFeo(n)) return n
  }
  const d = String(jid || '').split('@')[0].replace(/\D/g, '')
  if (d) {
    for (const [key, u] of Object.entries(global.db?.data?.users || {})) {
      if (String(key).split('@')[0].replace(/\D/g, '') === d && u?.name && !nombreFeo(u.name)) {
        return limpiaNombre(u.name)
      }
    }
  }
  return ''
}
