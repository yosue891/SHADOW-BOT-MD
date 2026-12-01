import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  downloadMediaMessage,
  downloadContentFromMessage,
  proto
} from '@whiskeysockets/baileys'

const execFileAsync = promisify(execFile)
const tmp = path.join(process.cwd(), 'tmp')

if (!fs.existsSync(tmp)) {
  fs.mkdirSync(tmp, { recursive: true })
}

let ffmpegPathCache = null
async function obtenerRutaFfmpeg() {
  if (ffmpegPathCache) return ffmpegPathCache
  if (process.env.FFMPEG_PATH) {
    ffmpegPathCache = process.env.FFMPEG_PATH
    return process.env.FFMPEG_PATH
  }
  try {
    await execFileAsync('ffmpeg', ['-version'])
    ffmpegPathCache = 'ffmpeg'
    return 'ffmpeg'
  } catch {
    try {
      const installer = await import('@ffmpeg-installer/ffmpeg')
      const p = installer?.default?.path || installer?.path
      if (p) {
        ffmpegPathCache = p
        return p
      }
    } catch {}
  }
  ffmpegPathCache = 'ffmpeg'
  return 'ffmpeg'
}

function isAnimatedWebp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return false
  return buffer.includes(Buffer.from('ANIM')) || buffer.includes(Buffer.from('ANMF')) || (buffer[20] & 0x02) !== 0
}

function extractAudioFromTag1074(wrapper) {
  try {
    if (!Buffer.isBuffer(wrapper) || wrapper.length < 10) return null
    // Tag 26 = (26 << 3) | 2 = 210 (0xd2, 0x01)
    const tag26 = Buffer.from([0xd2, 0x01])
    const idx = wrapper.lastIndexOf(tag26)
    if (idx === -1) return null
    let pos = idx + 2
    let len = 0
    let shift = 0
    while (pos < wrapper.length) {
      const b = wrapper[pos++]
      len |= (b & 0x7f) << shift
      if ((b & 0x80) === 0) break
      shift += 7
    }
    if (len <= 0 || pos + len > wrapper.length) return null
    const extractedAudioBytes = wrapper.subarray(pos, pos + len)
    return proto.Message.AudioMessage.decode(extractedAudioBytes)
  } catch {
    return null
  }
}

function findStickerMessage(msg) {
  if (!msg) return null
  if (msg.stickerMessage) return msg.stickerMessage
  if (msg.mtype === 'stickerMessage') return msg.msg || msg
  for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage']) {
    if (msg[key]?.message) {
      const found = findStickerMessage(msg[key].message)
      if (found) return found
    }
  }
  return null
}

function findAudioMessage(msg) {
  if (!msg) return null
  if (msg.audioMessage) return msg.audioMessage
  if (msg.mtype === 'audioMessage') return msg.msg || msg
  if (msg.stickerMessage?.audioMessage) return msg.stickerMessage.audioMessage
  if (msg.msg?.audioMessage) return msg.msg.audioMessage

  if (msg[1074] && Buffer.isBuffer(msg[1074])) {
    const audio = extractAudioFromTag1074(msg[1074])
    if (audio) return audio
  }

  for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage']) {
    if (msg[key]?.message) {
      const found = findAudioMessage(msg[key].message)
      if (found) return found
    }
  }
  return null
}

async function descargarBuffer(mediaObj, conn, tipo = 'sticker') {
  if (!mediaObj) return null
  if (Buffer.isBuffer(mediaObj)) return mediaObj
  if (mediaObj.buffer && Buffer.isBuffer(mediaObj.buffer)) return mediaObj.buffer

  if (typeof mediaObj.download === 'function') {
    try {
      const b = await mediaObj.download()
      if (Buffer.isBuffer(b) && b.length > 0) return b
    } catch {}
  }

  try {
    const b = await downloadMediaMessage(
      mediaObj,
      'buffer',
      {},
      { reuploadRequest: conn?.updateMediaMessage }
    )
    if (Buffer.isBuffer(b) && b.length > 0) return b
  } catch {}

  const rawInfo =
    mediaObj.msg ||
    mediaObj.message?.stickerMessage ||
    mediaObj.message?.audioMessage ||
    mediaObj.message?.imageMessage ||
    mediaObj.message?.videoMessage ||
    mediaObj

  if (rawInfo && (rawInfo.url || rawInfo.directPath)) {
    try {
      const stream = await downloadContentFromMessage(rawInfo, tipo)
      const chunks = []
      for await (const chunk of stream) {
        chunks.push(chunk)
      }
      const b = Buffer.concat(chunks)
      if (b.length > 0) return b
    } catch {}
  }

  return null
}

async function convertirStickerAVideo({ webpPath, audioPath, outputPath, isAnimated, ffmpegBin }) {
  const gifPath = webpPath.replace(/\.webp$/i, '.gif')
  let videoInput = webpPath
  let usedGif = false

  if (isAnimated) {
    try {
      await execFileAsync('convert', [webpPath, gifPath])
      if (fs.existsSync(gifPath) && fs.statSync(gifPath).size > 100) {
        videoInput = gifPath
        usedGif = true
      }
    } catch {}
  }

  try {
    const args = ['-y']

    if (audioPath && fs.existsSync(audioPath)) {
      if (isAnimated) {
        args.push('-stream_loop', '-1', '-i', videoInput)
      } else {
        args.push('-loop', '1', '-i', videoInput)
      }

      args.push(
        '-i', audioPath,
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-shortest',
        '-movflags', '+faststart',
        outputPath
      )
    } else {
      if (isAnimated) {
        args.push(
          '-i', videoInput,
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          outputPath
        )
      } else {
        args.push(
          '-loop', '1',
          '-i', videoInput,
          '-t', '5',
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          outputPath
        )
      }
    }

    await execFileAsync(ffmpegBin, args)
  } finally {
    if (usedGif && fs.existsSync(gifPath)) {
      try { fs.unlinkSync(gifPath) } catch {}
    }
  }
}

let handler = async (m, { conn, usedPrefix, command }) => {
  const target = m.quoted ? m.quoted : m
  const targetMessage = target?.message || (m.quoted ? m.quoted : null)

  const stickerInfo = findStickerMessage(targetMessage) || (target?.mtype === 'stickerMessage' ? target : null)

  if (!stickerInfo) {
    return m.reply(
      `📌 *[ TOVID • STICKER A VIDEO ]*\n\n` +
      `Debes responder a un *Sticker* (con o sin audio) para convertirlo en video.\n\n` +
      `*Uso:* Responde a un sticker con \`${usedPrefix + command}\``
    )
  }

  await m.react?.('⏳').catch(() => null)

  const id = crypto.randomBytes(8).toString('hex')
  const webpPath = path.join(tmp, `tovid_${id}.webp`)
  const audioPath = path.join(tmp, `tovid_${id}.ogg`)
  const outputPath = path.join(tmp, `tovid_${id}.mp4`)

  const ffmpegBin = await obtenerRutaFfmpeg()

  try {
    let webpBuffer = await descargarBuffer(target, conn, 'sticker')
    if (!webpBuffer && stickerInfo) {
      webpBuffer = await descargarBuffer(stickerInfo, conn, 'sticker')
    }

    if (!webpBuffer || !Buffer.isBuffer(webpBuffer) || webpBuffer.length < 10) {
      throw new Error('No se pudo descargar el sticker seleccionado.')
    }

    fs.writeFileSync(webpPath, webpBuffer)

    let audioInfo = findAudioMessage(targetMessage)

    if (!audioInfo && stickerInfo?.fileSha256) {
      const hash = Buffer.from(stickerInfo.fileSha256).toString('base64')
      const cached = global.__pendingAudioStickers?.get(hash)
      if (cached) {
        try {
          audioInfo = proto.Message.AudioMessage.decode(cached)
        } catch {}
      }
    }

    if (!audioInfo && m.quoted?.quoted) {
      const quotedParent = m.quoted.quoted
      audioInfo = findAudioMessage(quotedParent.message || quotedParent)
    }

    let hasAudio = false
    if (audioInfo) {
      let audioBuffer = null
      if (audioInfo.url || audioInfo.directPath) {
        audioBuffer = await descargarBuffer(audioInfo, conn, 'audio')
      } else if (audioInfo.audio && Buffer.isBuffer(audioInfo.audio)) {
        audioBuffer = audioInfo.audio
      }

      if (audioBuffer && Buffer.isBuffer(audioBuffer) && audioBuffer.length > 50) {
        fs.writeFileSync(audioPath, audioBuffer)
        hasAudio = true
      }
    }

    const isAnimated = isAnimatedWebp(webpBuffer)

    await convertirStickerAVideo({
      webpPath,
      audioPath: hasAudio ? audioPath : null,
      outputPath,
      isAnimated,
      ffmpegBin
    })

    if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 100) {
      throw new Error('La conversión de video falló o generó un archivo vacío.')
    }

    const videoBuffer = fs.readFileSync(outputPath)
    const caption = hasAudio
      ? '🎬 *¡Aquí tienes tu sticker con audio convertido en video!* 🔊'
      : '🎬 *¡Aquí tienes tu sticker convertido en video!*'

    await conn.sendMessage(
      m.chat,
      {
        video: videoBuffer,
        mimetype: 'video/mp4',
        caption
      },
      { quoted: m }
    )

    await m.react?.('✅').catch(() => null)

  } catch (error) {
    console.error('[TOVID ERROR]:', error)
    await m.react?.('❌').catch(() => null)
    return m.reply(`❌ Ocurrió un error al convertir el sticker a video:\n> ${error.message || error}`)

  } finally {
    for (const f of [webpPath, audioPath, outputPath]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f)
      } catch {}
    }
  }
}

handler.help = ['tovid <responder a sticker>']
handler.tags = ['transformador', 'stickers']
handler.command = ['tovid', 'tovideo', 'stickertovid', 'stickertovideo', 'stovid']

export {
  isAnimatedWebp,
  extractAudioFromTag1074,
  findStickerMessage,
  findAudioMessage,
  convertirStickerAVideo
}
export default handler
