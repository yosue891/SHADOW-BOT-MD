import { WAMessageStubType } from '@whiskeysockets/baileys'

function cleanJid(val) {
  if (!val) return ''
  if (typeof val === 'object') {
    val = val.phoneNumber || val.id || val.jid || val.lid || ''
  }
  if (typeof val === 'string') {
    let str = val.trim()
    if ((str.startsWith('{') && str.endsWith('}')) || str.includes('"id":')) {
      try {
        const parsed = JSON.parse(str)
        return cleanJid(parsed)
      } catch {
        const match = str.match(/"?id"?\s*:\s*"([^"\r\n}]+)/i)
        if (match) str = match[1]
      }
    }
    str = str.replace(/^["'\s{]+|["'\s}]+$/g, '')
    val = str
  }
  return String(val || '').trim()
}

function digitsOf(jid = '') {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
}

function esNombreFeo(n) {
  const s = String(n || '').trim()
  if (!s) return true
  if (s.includes('@lid') || s.includes('@s.whatsapp.net') || s.includes('@g.us')) return true
  const d = s.replace(/\D/g, '')
  if (d.length >= 8 && d === s.replace(/[\s+\-()]/g, '')) return true
  return false
}

function findPart(participants, raw) {
  if (!Array.isArray(participants) || !raw) return null
  const clean = cleanJid(raw)
  const d = digitsOf(clean)
  return participants.find((p) => {
    const ids = [p?.id, p?.lid, p?.jid, p?.phoneNumber].filter(Boolean).map(String)
    if (ids.some((j) => j === clean || j.split('@')[0] === clean.split('@')[0])) return true
    if (d && ids.some((j) => digitsOf(j) === d)) return true
    return false
  }) || null
}

async function nombreDe(conn, raw, participants) {
  const p = findPart(participants, raw)
  const jids = [
    p?.id, p?.jid, p?.phoneNumber && `${String(p.phoneNumber).replace(/\D/g, '')}@s.whatsapp.net`,
    cleanJid(raw)
  ].filter(Boolean)

  const dbNames = []
  for (const j of jids) {
    const u = global.db?.data?.users?.[j]
    if (u?.name) dbNames.push(u.name)
    const d = digitsOf(j)
    if (d) {
      const u2 = global.db?.data?.users?.[`${d}@s.whatsapp.net`]
      if (u2?.name) dbNames.push(u2.name)
    }
  }

  const candidatos = [
    p?.name,
    p?.notify,
    p?.verifiedName,
    p?.pushName,
    ...dbNames
  ]

  if (conn) {
    for (const j of jids) {
      try {
        const n = await conn.getName(j)
        if (n) candidatos.push(n)
      } catch {}
      const chat = conn.chats?.[j]
      if (chat?.name) candidatos.push(chat.name)
    }
  }

  for (const c of candidatos) {
    if (!esNombreFeo(c)) return String(c).trim()
  }
  return 'Alguien'
}

function jidMencion(p, raw) {
  if (p?.id && String(p.id).includes('@')) return p.id
  if (p?.jid && String(p.jid).includes('@')) return p.jid
  if (p?.lid && String(p.lid).includes('@')) return p.lid
  const clean = cleanJid(raw)
  if (clean.includes('@')) return clean
  const d = digitsOf(clean)
  return d ? `${d}@s.whatsapp.net` : ''
}

const handler = m => m
handler.before = async function (m, { conn, participants, groupMetadata }) {
  if (!m.messageStubType || !m.isGroup || m.messageStubType === WAMessageStubType.CIPHERTEXT) return

  try {
    console.log('[visto] stub type', m.messageStubType, WAMessageStubType[m.messageStubType] || '', m.messageStubParameters)
  } catch {}

  const chat = global.db?.data?.chats?.[m.chat]
  if (!chat || !chat.detect) return

  const primaryBot = chat.primaryBot
  if (primaryBot) {
    const primaryNum = primaryBot.split('@')[0].split(':')[0].replace(/\D/g, '')
    const botNum = (conn.user?.jid || conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '')
    if (primaryNum && botNum && primaryNum !== botNum) throw !1
  }

  const senderRaw = cleanJid(m?.sender || m?.participant || m?.key?.participant || '')
  const senderPart = findPart(participants, senderRaw)
  const actorName = await nombreDe(conn, senderRaw, participants)
  const actorMention = `*${actorName}*`
  const actorJid = jidMencion(senderPart, senderRaw)

  const rcanalBase = {
    isForwarded: true,
    forwardingScore: 1,
    forwardedNewsletterMessageInfo: {
      newsletterJid: global.channelRD?.id || '',
      serverMessageId: '',
      newsletterName: global.channelRD?.name || ''
    },
    matchedText: ''
  }

  const pp = await conn.profilePictureUrl(m.chat, 'image').catch(_ => null) || 'https://raw.githubusercontent.com/yosue891/Shadow-MD/refs/heads/main/Screenshot%202026-06-09%2016.03.08%20(1).png'

  const nombre = `> ❀ ${actorMention} ha cambiado el nombre del grupo.\n> ✦ Ahora el grupo se llama:\n> *${m.messageStubParameters?.[0] || ''}*.`
  const foto = `> ❀ Se ha cambiado la imagen del grupo.\n> ✦ Acción hecha por:\n> » ${actorMention}`
  const edit = `> ❀ ${actorMention} ha permitido que ${m.messageStubParameters?.[0] == 'on' ? 'solo admins' : 'todos'} puedan configurar el grupo.`
  const newlink = `> ❀ El enlace del grupo ha sido restablecido.\n> ✦ Acción hecha por:\n> » ${actorMention}`
  const status = `> ❀ El grupo ha sido ${m.messageStubParameters?.[0] == 'on' ? '*cerrado*' : '*abierto*'} por ${actorMention}\n> ✦ Ahora ${m.messageStubParameters?.[0] == 'on' ? '*solo admins*' : '*todos*'} pueden enviar mensaje.`

  const rawTargets = Array.isArray(m.messageStubParameters) && m.messageStubParameters.length
    ? m.messageStubParameters
    : (m.messageStubParameters ? [m.messageStubParameters] : [])

  const targetData = []
  for (const raw of rawTargets) {
    const clean = cleanJid(raw)
    if (!clean || clean === 'on' || clean === 'off') continue
    const p = findPart(participants, clean)
    const name = await nombreDe(conn, clean, participants)
    targetData.push({
      raw,
      clean,
      name,
      jid: jidMencion(p, clean)
    })
  }

  const targetText = targetData.map((t) => `*${t.name}*`).join(', ') || 'un usuario'

  const admingp = `> ❀ ${targetText} ahora ${targetData.length > 1 ? 'son admins' : 'es admin'} del grupo.\n> ✦ Acción hecha por:\n> » ${actorMention}`
  const noadmingp = `> ❀ ${targetText} deja de ser admin del grupo.\n> ✦ Acción hecha por:\n> » ${actorMention}`

  const mentions = Array.from(new Set(
    [actorJid, ...targetData.map((t) => t.jid)].filter((j) => typeof j === 'string' && j.includes('@'))
  ))

  const payload = (text) => ({ text, contextInfo: { ...rcanalBase, mentionedJid: mentions } })

  if (m.messageStubType == 21) {
    await this.sendMessage(m.chat, payload(nombre), { quoted: null })
  } else if (m.messageStubType == 22) {
    const rcanalFoto = { ...rcanalBase }
    delete rcanalFoto.matchedText
    await this.sendMessage(m.chat, { image: { url: pp }, caption: foto, contextInfo: { ...rcanalFoto, mentionedJid: mentions } }, { quoted: null })
  } else if (m.messageStubType == 23) {
    await this.sendMessage(m.chat, payload(newlink), { quoted: null })
  } else if (m.messageStubType == 25) {
    await this.sendMessage(m.chat, payload(edit), { quoted: null })
  } else if (m.messageStubType == 26) {
    await this.sendMessage(m.chat, payload(status), { quoted: null })
  } else if (m.messageStubType == 29) {
    await this.sendMessage(m.chat, payload(admingp), { quoted: null })
  } else if (m.messageStubType == 30) {
    await this.sendMessage(m.chat, payload(noadmingp), { quoted: null })
  }
}

export default handler
