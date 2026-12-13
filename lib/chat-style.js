const ESTILO = ['🎨', '🌈', '🎭', '🖌️', '✨']
const recent = new Set()

function pick() {
  return ESTILO[Math.floor(Math.random() * ESTILO.length)]
}

export function isChatStyleEvent(raw) {
  if (!raw) return false
  const msg = raw.message || {}
  const p = msg.protocolMessage || {}
  const t = p.type
  if (t === 34 || t === '34' || t === 'CHAT_THEME_SETTING' || t === 'chatThemeSetting') return true
  if (p.chatThemeSetting || p.chatTheme || msg.chatTheme || msg.chatThemeMessage) return true
  let blob = ''
  try { blob = JSON.stringify(msg).toLowerCase() } catch { return false }
  return /chattheme|chat_theme|animatedwallpaper|wallpaperid|themeid|colortheme|solidcolor/.test(blob)
}

async function reaccionar(sock, key, emoji) {
  const id = key?.id
  if (!id || !key.remoteJid) return
  if (recent.has(id)) return
  recent.add(id)
  if (recent.size > 400) recent.delete(recent.values().next().value)
  try {
    await sock.sendMessage(key.remoteJid, { react: { text: emoji, key } })
    return
  } catch {}
  try {
    await sock.relayMessage(
      key.remoteJid,
      {
        reactionMessage: {
          key,
          text: emoji,
          senderTimestampMs: Date.now().toString()
        }
      },
      { messageId: sock.generateMessageTag?.() }
    )
  } catch (e) {
    console.warn('[chat-style]', e?.message || e)
  }
}

export async function handleChatStyleUpsert(sock, chatUpdate) {
  const messages = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : []
  for (const msg of messages) {
    if (!isChatStyleEvent(msg)) continue
    const jid = msg.key?.remoteJid || ''
    if (!jid.endsWith('@g.us') && !jid.includes('@newsletter')) continue
    console.log('[visto] chat style type', msg.message?.protocolMessage?.type, chatUpdate.type)
    await reaccionar(sock, msg.key, pick())
  }
}

export function bindChatStyle(sock) {
  if (!sock?.ev || sock.__chatStyleBound) return
  sock.__chatStyleBound = true
  sock.ev.on('messages.upsert', (u) => {
    handleChatStyleUpsert(sock, u).catch((e) => console.warn('[chat-style]', e?.message || e))
  })
}
