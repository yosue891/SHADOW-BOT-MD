const REWARDS = [10000, 15000, 20000, 25000]
const COOLDOWN = 30 * 24 * 60 * 60 * 1000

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

  const cuentas = cuentasDelUsuario(m)
  const principal = cuentas.find((c) => c.jid === normJid(m.sender)) || cuentas[0]
  const user = principal.user
  const now = Date.now()
  user.christmas = Number(user.christmas) || 0
  const timeRemaining = user.christmas + COOLDOWN - now

  if (user.christmas && timeRemaining > 0) {
    return m.reply(`🎅 Ya reclamaste tu regalo navideño este mes. Vuelve en:\n *${msToTime(timeRemaining)}* 🎄`)
  }

  const coinReward = pickRandom(REWARDS)

  for (const c of cuentas) {
    c.user.coin = (Number(c.user.coin) || 0) + coinReward
    c.user.christmas = now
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

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)]
}

function msToTime(duration) {
  var days = Math.floor(duration / (1000 * 60 * 60 * 24))
  var hours = Math.floor((duration % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))
  var minutes = Math.floor((duration % (1000 * 60 * 60)) / (1000 * 60))
  return `${days} días ${hours} horas ${minutes} minutos`
}
