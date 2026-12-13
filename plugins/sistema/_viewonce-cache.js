import { findInnerMedia, downloadMediaPayload } from '../herramientas/herras-ver.js'
import { putViewOnce } from '../../lib/viewonce-cache.js'

function esViewOnce(m) {
  const msg = m?.message
  if (!msg) return false
  if (msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension) return true
  if (m.msg?.viewOnce === true) return true
  const inner = m.msg || {}
  if (inner.viewOnce === true) return true
  const t = m.mtype || ''
  if (/viewOnce/i.test(t)) return true
  return false
}

function unwrap(msg) {
  let n = msg
  for (let i = 0; i < 6 && n; i++) {
    n =
      n.viewOnceMessage?.message ||
      n.viewOnceMessageV2?.message ||
      n.viewOnceMessageV2Extension?.message ||
      n.ephemeralMessage?.message ||
      n.documentWithCaptionMessage?.message ||
      n
    if (!n?.viewOnceMessage && !n?.viewOnceMessageV2 && !n?.viewOnceMessageV2Extension && !n?.ephemeralMessage) break
  }
  return n
}

export async function all(m, { conn } = {}) {
  try {
    if (!m?.message || m.fromMe) return
    if (!esViewOnce(m) && !findInnerMedia(m.message)?.media?.viewOnce) {
      const media = findInnerMedia(m.message)
      if (!media?.media?.viewOnce) return
    }

    const id = m.key?.id || m.id
    if (!id) return

    const mediaPayload = findInnerMedia(m.message) || findInnerMedia(m.msg) || findInnerMedia(unwrap(m.message))
    if (!mediaPayload?.media) return

    const buffer = await downloadMediaPayload(mediaPayload, m, conn || this)
    if (!buffer?.length) return

    putViewOnce({
      id,
      chat: m.chat,
      sender: m.sender,
      participant: m.key?.participant || m.sender,
      buffer,
      type: mediaPayload.type,
      mimetype: mediaPayload.media.mimetype || '',
      caption: mediaPayload.media.caption || '',
      fileName: mediaPayload.media.fileName || '',
      ptt: Boolean(mediaPayload.media.ptt),
      rawMessage: unwrap(m.message)
    })
  } catch (e) {
    console.warn('[viewonce-cache]', e?.message || e)
  }
}
