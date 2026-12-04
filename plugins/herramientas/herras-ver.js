import crypto from 'crypto'
import { downloadContentFromMessage, downloadMediaMessage, getMediaKeys } from '@whiskeysockets/baileys'

const ANDROID_USER_AGENT = 'WhatsApp/2.24.24.78 A'

function getMediaType(media) {
  const mime = String(media?.mimetype || '').toLowerCase()
  if (mime.includes('video')) return 'video'
  if (mime.includes('audio')) return 'audio'
  if (mime.includes('image')) return 'image'
  return 'document'
}

export function findInnerMedia(target, depth = 0) {
  if (!target || typeof target !== 'object' || depth > 8) return null

  // Si el objeto ya tiene directPath o url junto con mimetype o mediaKey
  if ((target.url || target.directPath) && (target.mimetype || target.mediaKey)) {
    return {
      media: target,
      type: getMediaType(target)
    }
  }

  const keys = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage']
  for (const k of keys) {
    if (target[k] && (target[k].url || target[k].directPath)) {
      return {
        media: target[k],
        type: k.replace('Message', '').toLowerCase()
      }
    }
  }

  // Buscar en propiedades comunes de Baileys / WhatsApp
  const subKeys = [
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'ephemeralMessage',
    'documentWithCaptionMessage',
    'message',
    'mediaMessage',
    'msg',
    'fakeObj',
    'vM'
  ]
  for (const sk of subKeys) {
    if (target[sk]) {
      const found = findInnerMedia(target[sk], depth + 1)
      if (found) return found
    }
  }

  // Búsqueda recursiva general
  for (const k of Object.keys(target)) {
    if (target[k] && typeof target[k] === 'object' && !subKeys.includes(k) && !keys.includes(k)) {
      const found = findInnerMedia(target[k], depth + 1)
      if (found) return found
    }
  }

  return null
}

/**
 * Descarga y desencripta el archivo multimedia haciéndose pasar por
 * la aplicación oficial de WhatsApp para Android (evitando el bloqueo
 * impuesto por Meta a WhatsApp Web/Desktop para mensajes ViewOnce).
 */
export async function downloadAndroidEncryptedMedia(media, type) {
  if (!media || !media.mediaKey) return null

  let mediaKey = media.mediaKey
  if (mediaKey?.data && Array.isArray(mediaKey.data)) {
    mediaKey = Buffer.from(mediaKey.data)
  } else if (!Buffer.isBuffer(mediaKey)) {
    mediaKey = Buffer.from(mediaKey)
  }

  const host = media.url ? new URL(media.url).host : 'mmg.whatsapp.net'
  const downloadUrl = media.directPath
    ? `https://${host}${media.directPath}`
    : media.url

  if (!downloadUrl) return null

  const keys = await getMediaKeys(mediaKey, type)

  // Cabeceras idénticas a las emitidas por la app oficial de WhatsApp en Android
  const headers = {
    'User-Agent': ANDROID_USER_AGENT,
    'Accept': '*/*',
    'Accept-Encoding': 'gzip, deflate',
    'Connection': 'keep-alive',
    'Host': host
  }

  const res = await fetch(downloadUrl, {
    headers,
    signal: AbortSignal.timeout(60000)
  })

  if (!res.ok) {
    throw new Error(`WhatsApp CDN returned status ${res.status}`)
  }

  const encryptedBuf = Buffer.from(await res.arrayBuffer())
  if (!encryptedBuf || encryptedBuf.length === 0) return null

  // Desencriptación AES-256-CBC
  const AES_CHUNK_SIZE = 16
  const toSmallestChunkSize = (n) => Math.floor(n / AES_CHUNK_SIZE) * AES_CHUNK_SIZE
  const decryptLength = toSmallestChunkSize(encryptedBuf.length)
  const dataToDecrypt = encryptedBuf.subarray(0, decryptLength)

  const decipher = crypto.createDecipheriv('aes-256-cbc', keys.cipherKey, keys.iv)
  const decrypted = Buffer.concat([decipher.update(dataToDecrypt), decipher.final()])
  return decrypted
}

export async function downloadMediaPayload(mediaPayload, quoted, conn) {
  if (!mediaPayload || !mediaPayload.media) return null

  const { media, type } = mediaPayload
  const cleanMedia = { ...media }

  // Normalizar mediaKey si viene serializado como Buffer JSON o array
  if (cleanMedia.mediaKey) {
    if (cleanMedia.mediaKey?.data && Array.isArray(cleanMedia.mediaKey.data)) {
      cleanMedia.mediaKey = Buffer.from(cleanMedia.mediaKey.data)
    } else if (!Buffer.isBuffer(cleanMedia.mediaKey)) {
      cleanMedia.mediaKey = Buffer.from(cleanMedia.mediaKey)
    }
  }

  // 1. Método principal: emulación de cliente WhatsApp Android (sin cabecera Origin Web)
  try {
    const androidBuf = await downloadAndroidEncryptedMedia(cleanMedia, type)
    if (Buffer.isBuffer(androidBuf) && androidBuf.length > 0) {
      return androidBuf
    }
  } catch (errAndroid) {
    console.warn('[VER ANDROID] Falló descarga directa Android, probando alternativas:', errAndroid?.message)
  }

  // 2. Método Baileys downloadContentFromMessage con cabeceras Android
  if (cleanMedia.url || cleanMedia.directPath) {
    try {
      const stream = await downloadContentFromMessage(cleanMedia, type, {
        options: {
          headers: {
            'User-Agent': ANDROID_USER_AGENT,
            'Accept': '*/*',
            'Accept-Encoding': 'gzip, deflate',
            'Connection': 'keep-alive'
          }
        }
      })
      if (stream) {
        const chunks = []
        for await (const chunk of stream) {
          chunks.push(chunk)
        }
        const buf = Buffer.concat(chunks)
        if (buf.length > 0) return buf
      }
    } catch (errStream) {
      console.warn('[VER] Error en downloadContentFromMessage:', errStream?.message)
    }
  }

  // 3. Intentar con quoted.download() si está disponible
  if (typeof quoted?.download === 'function') {
    try {
      const buf = await quoted.download()
      if (Buffer.isBuffer(buf) && buf.length > 0) return buf
    } catch {}
  }

  // 4. Intentar con downloadMediaMessage de Baileys
  if (quoted) {
    try {
      const wrapMsg = {
        key: quoted.key || {},
        message: {
          [`${type}Message`]: cleanMedia
        }
      }
      const buf = await downloadMediaMessage(
        wrapMsg,
        'buffer',
        {},
        { reuploadRequest: conn?.updateMediaMessage }
      )
      if (Buffer.isBuffer(buf) && buf.length > 0) return buf
    } catch {}
  }

  // 5. Intentar con conn.downloadM si está implementado en lib/simple.js
  if (typeof conn?.downloadM === 'function') {
    try {
      const buf = await conn.downloadM(cleanMedia, type)
      if (Buffer.isBuffer(buf) && buf.length > 0) return buf
    } catch {}
  }

  return null
}

let handler = async (m, { conn, usedPrefix }) => {
  const quoted = m.quoted
  const contextQuoted = m.msg?.contextInfo?.quotedMessage || m.message?.extendedTextMessage?.contextInfo?.quotedMessage

  if (!quoted && !contextQuoted && !m.message?.viewOnceMessage && !m.message?.viewOnceMessageV2) {
    return conn.reply(
      m.chat,
      `> ❐ Por favor, responde a un mensaje de una sola vez (ViewOnce) para ver su contenido.`,
      m
    )
  }

  try {
    await m.react?.('🕒').catch(() => null)

    // Buscar el payload multimedia en quoted, contextInfo o en el propio mensaje
    const mediaPayload =
      findInnerMedia(quoted) ||
      findInnerMedia(contextQuoted) ||
      findInnerMedia(m.message)

    if (!mediaPayload || !mediaPayload.media) {
      await m.react?.('⚠️').catch(() => null)
      return conn.reply(
        m.chat,
        `⚠️ No se encontró contenido multimedia válido en el mensaje citado.\n> Asegúrate de responder directamente a una imagen, video o nota de voz de una sola vez.`,
        m
      )
    }

    const { media, type } = mediaPayload
    const buffer = await downloadMediaPayload(mediaPayload, quoted, conn)

    if (!buffer || buffer.length === 0) {
      await m.react?.('✖️').catch(() => null)
      return conn.reply(
        m.chat,
        `✦ Lo sentimos, no se pudo descargar el contenido multimedia.\n> Es posible que el mensaje de una sola vez ya haya expirado en los servidores de WhatsApp.`,
        m
      )
    }

    const caption = media.caption || media.text || quoted?.caption || quoted?.text || ''
    const mimetype = media.mimetype || ''

    if (type === 'video') {
      await conn.sendMessage(
        m.chat,
        {
          video: buffer,
          caption: caption,
          mimetype: mimetype || 'video/mp4'
        },
        { quoted: m }
      )
    } else if (type === 'image') {
      await conn.sendMessage(
        m.chat,
        {
          image: buffer,
          caption: caption,
          mimetype: mimetype || 'image/jpeg'
        },
        { quoted: m }
      )
    } else if (type === 'audio') {
      await conn.sendMessage(
        m.chat,
        {
          audio: buffer,
          mimetype: mimetype || 'audio/ogg; codecs=opus',
          ptt: Boolean(media.ptt)
        },
        { quoted: m }
      )
    } else if (type === 'document') {
      await conn.sendMessage(
        m.chat,
        {
          document: buffer,
          caption: caption,
          mimetype: mimetype || 'application/octet-stream',
          fileName: media.fileName || 'viewOnce_file'
        },
        { quoted: m }
      )
    }

    await m.react?.('✔️').catch(() => null)
  } catch (e) {
    console.error('[HERRAS-VER ERROR]:', e)
    await m.react?.('✖️').catch(() => null)
    conn.reply(
      m.chat,
      `⚠︎ Se ha producido un problema.\n> Usa *${usedPrefix}report* para informarlo.\n\n${e.message || e}`,
      m
    )
  }
}

handler.help = ['ver']
handler.tags = ['tools']
handler.command = ['readviewonce', 'read', 'readvo', 'ver']

export default handler
