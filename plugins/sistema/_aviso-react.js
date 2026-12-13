import { WAMessageStubType } from '@whiskeysockets/baileys'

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

function emojiPara(stub) {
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
  return pick(['👀', '💬', '📌', '⚡'])
}

const handler = (m) => m
handler.before = async function (m, { conn }) {
  if (!m?.isGroup || !m.messageStubType || !m.key) return
  if (m.messageStubType === WAMessageStubType.CIPHERTEXT || m.messageStubType === 2) return

  const chat = global.db?.data?.chats?.[m.chat]
  const primaryBot = chat?.primaryBot
  if (primaryBot) {
    const primaryNum = String(primaryBot).split('@')[0].split(':')[0].replace(/\D/g, '')
    const botNum = String(conn.user?.jid || conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '')
    if (primaryNum && botNum && primaryNum !== botNum) return
  }

  const emoji = emojiPara(m.messageStubType)
  if (!emoji) return

  try {
    await conn.sendMessage(m.chat, {
      react: {
        text: emoji,
        key: m.key
      }
    })
  } catch {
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
}

export default handler
