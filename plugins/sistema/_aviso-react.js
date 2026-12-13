import { WAMessageStubType } from '@whiskeysockets/baileys'
import { isChatStyleEvent } from '../../lib/chat-style.js'

const recent = new Set()

const EMOJIS = {
  21: ['✏️', '📝', '🏷️'],
  22: ['🖼️', '📸', '🌸'],
  23: ['🔗', '🆕', '♻️'],
  25: ['⚙️', '🛠️', '🔧'],
  26: ['🔓', '🔒', '📣'],
  27: ['👋', '🎉', '✨', '🥳'],
  28: ['🚪', '👢', '⚡'],
  29: ['👑', '⭐', '🛡️'],
  30: ['📉', '⬇️', '🥲'],
  31: ['📩', '✉️', '🎫'],
  32: ['👋', '🥀', '💔', '🕊️'],
  71: ['✅', '🤝', '🌟']
}

const ESTILO = ['🎨', '🌈', '🎭', '🖌️', '✨']

const POR_NOMBRE = {
  GROUP_CHANGE_SUBJECT: '✏️',
  GROUP_CHANGE_ICON: '🖼️',
  GROUP_CHANGE_INVITE_LINK: '🔗',
  GROUP_CHANGE_RESTRICT: '⚙️',
  GROUP_CHANGE_ANNOUNCE: '📣',
  GROUP_PARTICIPANT_ADD: '👋',
  GROUP_PARTICIPANT_INVITE: '📩',
  GROUP_PARTICIPANT_ADD_REQUEST_JOIN: '✅',
  GROUP_PARTICIPANT_REMOVE: '🚪',
  GROUP_PARTICIPANT_LEAVE: '🥀',
  GROUP_PARTICIPANT_PROMOTE: '👑',
  GROUP_PARTICIPANT_DEMOTE: '📉'
}

function pick(list) {
  const arr = Array.isArray(list) ? list : [list]
  return arr[Math.floor(Math.random() * arr.length)]
}

function dumpMsg(m) {
  try {
    return JSON.stringify(m.message || {}).slice(0, 800)
  } catch {
    return ''
  }
}

function esCambioEstilo(m) {
  if (isChatStyleEvent(m)) return true
  const blob = dumpMsg(m).toLowerCase()
  if (/chattheme|chat_theme|wallpaper|animatedwallpaper|colortheme|bubbl|themeid|estilo|tema/.test(blob)) return true
  const name = String(WAMessageStubType[m.messageStubType] || m.messageStubType || '')
  if (/THEME|WALLPAPER|STYLE|COLOR|BUBBLE|FONDO|ESTILO/i.test(name)) return true
  const params = (m.messageStubParameters || []).join(' ')
  if (/estilo|tema|wallpaper|fondo|theme|color/i.test(params)) return true
  return false
}

function emojiPara(m) {
  if (esCambioEstilo(m)) return pick(ESTILO)
  const stub = m.messageStubType
  const n = Number(stub)
  if (EMOJIS[n]) return pick(EMOJIS[n])
  const name = typeof stub === 'string' ? stub : (WAMessageStubType[stub] || '')
  if (name && POR_NOMBRE[name]) return POR_NOMBRE[name]
  if (/ADD|JOIN|INVITE/i.test(name)) return pick(EMOJIS[27])
  if (/LEAVE/i.test(name)) return pick(EMOJIS[32])
  if (/REMOVE|KICK/i.test(name)) return pick(EMOJIS[28])
  if (/PROMOTE/i.test(name)) return '👑'
  if (/DEMOTE/i.test(name)) return '📉'
  if (/ANNOUNCE|LOCK/i.test(name)) return '📣'
  if (/SUBJECT|TITLE/i.test(name)) return '✏️'
  if (/ICON|PHOTO/i.test(name)) return '🖼️'
  if (stub) return pick(['👀', '💬', '📌', '⚡'])
  return pick(ESTILO)
}

function yaReacciono(id) {
  if (!id) return false
  if (recent.has(id)) return true
  recent.add(id)
  if (recent.size > 400) {
    const first = recent.values().next().value
    recent.delete(first)
  }
  return false
}

async function reaccionar(conn, m, emoji) {
  if (!conn || !m?.key || !emoji) return
  const id = m.key.id
  if (yaReacciono(id)) return
  try {
    await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } })
    return
  } catch {}
  try {
    await conn.relayMessage(
      m.chat,
      {
        reactionMessage: {
          key: m.key,
          text: emoji,
          senderTimestampMs: Date.now().toString()
        }
      },
      { messageId: conn.generateMessageTag?.() }
    )
  } catch (e) {
    console.warn('[aviso-react]', e?.message || e)
  }
}

function esChatGrupo(m) {
  const jid = m.chat || m.key?.remoteJid || ''
  return m.isGroup || String(jid).endsWith('@g.us') || String(jid).includes('@newsletter')
}

async function procesar(m, conn) {
  if (!m?.key || !esChatGrupo(m)) return
  if (m.messageStubType === WAMessageStubType.CIPHERTEXT || m.messageStubType === 2) return

  const chat = global.db?.data?.chats?.[m.chat]
  const primaryBot = chat?.primaryBot
  if (primaryBot) {
    const primaryNum = String(primaryBot).split('@')[0].split(':')[0].replace(/\D/g, '')
    const botNum = String(conn.user?.jid || conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '')
    if (primaryNum && botNum && primaryNum !== botNum) return
  }

  const hayStub = Boolean(m.messageStubType)
  const hayEstilo = esCambioEstilo(m)
  const proto = m.message?.protocolMessage
  if (!hayStub && !hayEstilo && !proto) return
  if (proto && !hayEstilo && !hayStub) {
    const t = Number(proto.type)
    if (t === 0 || t === 7 || t === 14) return
  }

  const emoji = emojiPara(m)
  await reaccionar(conn, m, emoji)
}

const handler = (m) => m
handler.before = async function (m, { conn }) {
  await procesar(m, conn || this)
}
handler.all = async function (m, { conn } = {}) {
  await procesar(m, conn || this)
}

export default handler
