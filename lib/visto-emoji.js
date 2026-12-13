const EMOJI = '👀'

function logVisto(extra) {
  try {
    console.log('[visto]', extra)
  } catch {}
}

export async function relayEmojiVisto(sock, key, emoji = EMOJI) {
  if (!sock?.relayMessage || !key?.id || !key?.remoteJid) return
  try {
    await sock.relayMessage(
      key.remoteJid,
      {
        reactionMessage: {
          key: {
            remoteJid: key.remoteJid,
            fromMe: Boolean(key.fromMe),
            id: key.id,
            participant: key.participant || undefined
          },
          text: emoji,
          senderTimestampMs: Date.now().toString()
        }
      },
      { messageId: sock.generateMessageTag?.() }
    )
  } catch (e) {
    console.warn('[visto] relay emoji:', e?.message || e)
  }
}

export function bindVistoEmoji(sock) {
  if (!sock?.ev || sock.__vistoEmojiBound) return
  sock.__vistoEmojiBound = true

  sock.ev.on('message-receipt.update', async (updates) => {
    if (!Array.isArray(updates)) return
    for (const u of updates) {
      const receipt = u?.receipt || {}
      const type = receipt.playedTimestamp
        ? 'played'
        : receipt.readTimestamp
          ? 'read'
          : receipt.receiptTimestamp
            ? 'receipt'
            : 'unknown'
      logVisto({
        event: 'message-receipt.update',
        type,
        jid: u?.key?.remoteJid,
        id: u?.key?.id,
        user: receipt.userJid || receipt.participant,
        played: receipt.playedTimestamp || null,
        read: receipt.readTimestamp || null
      })
      if (type === 'played') {
        await relayEmojiVisto(sock, u.key, EMOJI)
      }
    }
  })

  sock.ev.on('messages.update', async (updates) => {
    if (!Array.isArray(updates)) return
    for (const u of updates) {
      const status = u?.update?.status
      if (status == null) continue
      logVisto({
        event: 'messages.update',
        type: status,
        jid: u?.key?.remoteJid,
        id: u?.key?.id
      })
    }
  })
}
