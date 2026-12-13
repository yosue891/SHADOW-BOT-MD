const REWARDS = [10000, 15000, 20000, 25000]

function digitsOf(jid = '') {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
}

function normJid(jid = '') {
  if (!jid) return ''
  if (typeof jid === 'object') jid = jid.jid || jid.id || jid.phoneNumber || jid.lid || ''
  return String(jid).trim().replace(/:\d+@/, '@')
}

function identityKeys(m) {
  const keys = new Set()
  const add = (j) => {
    const n = normJid(j)
    if (n && n.includes('@')) keys.add(n)
  }
  add(m.sender)
  add(m.participant)
  add(m.key?.participant)
  add(m.key?.participantAlt)
  const mapped = global.__shadowLidCache?.get(normJid(m.sender))
  if (mapped) add(mapped)
  const d = digitsOf(m.sender)
  if (d) {
    add(`${d}@s.whatsapp.net`)
    add(`${d}@lid`)
  }
  return [...keys]
}

function ensureUser(jid) {
  if (!global.db) global.db = { data: {} }
  if (!global.db.data) global.db.data = {}
  if (!global.db.data.users) global.db.data.users = {}
  if (!global.db.data.users[jid] || typeof global.db.data.users[jid] !== 'object') {
    global.db.data.users[jid] = { coin: 0, bank: 0, exp: 0 }
  }
  const u = global.db.data.users[jid]
  if (typeof u.coin !== 'number' || Number.isNaN(u.coin)) u.coin = Number(u.coin) || 0
  if (typeof u.bank !== 'number' || Number.isNaN(u.bank)) u.bank = Number(u.bank) || 0
  return u
}

function cuentasDelUsuario(m) {
  const keys = identityKeys(m)
  const d = digitsOf(m.sender)
  if (d) {
    for (const jid of Object.keys(global.db?.data?.users || {})) {
      if (digitsOf(jid) === d) keys.push(jid)
    }
  }
  const uniq = [...new Set(keys.filter(Boolean))]
  if (!uniq.length && m.sender) uniq.push(normJid(m.sender))
  return uniq.map((jid) => ({ jid, user: ensureUser(jid) }))
}

var handler = async (m, { conn, usedPrefix }) => {
  if (m.isGroup && global.db.data.chats[m.chat] && global.db.data.chats[m.chat].economy === false) {
    return m.reply(`《✦》Los comandos de *Economía* están desactivados en este grupo.\n\nUn *administrador* puede activarlos con:\n» *${usedPrefix}economy on*`)
  }

  const { year, month } = fechaVE()
  if (month !== 12) {
    return m.reply(`🎅 El regalo de Navidad solo se puede reclamar en *diciembre*.\n🎄 Vuelve el 1 de diciembre, Shadow Garden te estará esperando.`)
  }

  const cuentas = cuentasDelUsuario(m)
  const yaReclamo = cuentas.some((c) => Number(c.user.christmasYear) === year || (c.user.christmas && fechaVE(c.user.christmas).year === year && fechaVE(c.user.christmas).month === 12))
  if (yaReclamo) {
    return m.reply(`🎅 Ya reclamaste tu regalo navideño de *${year}*.\n🎄 Solo una vez al año. Vuelve en diciembre de *${year + 1}*.`)
  }

  const coinReward = pickRandom(REWARDS)
  const now = Date.now()

  for (const c of cuentas) {
    c.user.coin = (Number(c.user.coin) || 0) + coinReward
    c.user.christmas = now
    c.user.christmasYear = year
  }

  try {
    if (typeof global.db.write === 'function') await global.db.write()
  } catch {}

  const saldo = Number(ensureUser(normJid(m.sender)).coin) || 0
  await m.react('🎄')

  return m.reply(`
┏━━━━━━━━━━━━━━━━━━━┓
🎄🎅 *S H A D O W - B O T • N A V I D A D* 🎅🎄
┗━━━━━━━━━━━━━━━━━━━┛

✨ En esta temporada navideña de Shadow Garden,
Lord Shadow te entrega este regalo especial...

🎁 Has recibido: *¥${coinReward.toLocaleString()} ${global.currency || 'pesos'}*
💵 Tu cartera ahora: *¥${saldo.toLocaleString()}*

🎅 UwU ¡Feliz Navidad desde las sombras! 🎄
Usa *${usedPrefix || '#'}bal* para verlo.
`)
}

handler.help = ['navidad', 'christmas', 'regalo']
handler.tags = ['rpg']
handler.command = ['navidad', 'christmas', 'regalo', 'regalonavidad']
handler.group = true
handler.register = true

export default handler

function fechaVE(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: 'numeric'
  }).formatToParts(new Date(ts))
  const get = (t) => Number(parts.find((p) => p.type === t)?.value)
  return { year: get('year'), month: get('month') }
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)]
}
