import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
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

let webpmuxLoaded = false
async function getWebpmuxImage() {
  const pkg = await import('node-webpmux')
  const Image = pkg.default?.Image || pkg.Image
  if (!webpmuxLoaded) {
    if (typeof Image.initLib === 'function') {
      await Image.initLib()
    }
    webpmuxLoaded = true
  }
  return Image
}

function isAnimatedWebp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return false
  return (
    buffer.includes(Buffer.from('ANIM')) ||
    buffer.includes(Buffer.from('ANMF')) ||
    (buffer[20] & 0x02) !== 0
  )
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

const DECODE_PATCHED = Symbol.for('yuta.soundSticker.decode.patched')
function installMessageDecodePatch() {
  const Message = proto.Message
  if (!Message || Message.decode[DECODE_PATCHED]) return

  const origDecode = Message.decode

  function patchedDecode(reader, length) {
    let rawBuf = null
    if (Buffer.isBuffer(reader)) rawBuf = reader
    else if (reader && Buffer.isBuffer(reader.buf)) rawBuf = reader.buf
    else if (reader instanceof Uint8Array) rawBuf = Buffer.from(reader)

    const msg = origDecode.call(this, reader, length)

    if (rawBuf) {
      const audio = extractAudioFromTag1074(rawBuf)
      if (audio) {
        if (!msg.stickerMessage) msg.stickerMessage = {}
        msg.stickerMessage.audioMessage = audio
        if (msg.stickerMessage.fileSha256) {
          const hash = Buffer.from(msg.stickerMessage.fileSha256).toString('base64')
          global.__soundStickerCache = global.__soundStickerCache || new Map()
          global.__soundStickerCache.set(hash, audio)
        }
      }
    }
    return msg
  }

  patchedDecode[DECODE_PATCHED] = true
  Message.decode = patchedDecode
}

try {
  installMessageDecodePatch()
} catch {}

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

async function getAudioDuration(audioPath, ffmpegBin) {
  try {
    await execFileAsync(ffmpegBin, ['-i', audioPath])
  } catch (err) {
    const errStr = (err?.stderr || err?.stdout || '').toString()
    const match = errStr.match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/i)
    if (match) {
      const h = parseFloat(match[1]) || 0
      const m = parseFloat(match[2]) || 0
      const s = parseFloat(match[3]) || 0
      return Math.max(1, h * 3600 + m * 60 + s)
    }
  }
  return 5
}

async function convertirStickerAVideo({ webpPath, audioPath, outputPath, isAnimated, ffmpegBin }) {
  let audioDuration = 5
  if (audioPath && fs.existsSync(audioPath)) {
    audioDuration = await getAudioDuration(audioPath, ffmpegBin)
  }

  // 1. Si es WebP animado, decodificar los frames con node-webpmux (libwebp WASM) y canalizar rawvideo rgba a FFmpeg
  if (isAnimated) {
    try {
      const Image = await getWebpmuxImage()
      const img = new Image()
      await img.load(webpPath)

      const w = img.width
      const h = img.height
      const numFrames = img.frames?.length || 0

      if (numFrames > 0 && w > 0 && h > 0) {
        let totalDelay = 0
        for (const f of img.frames) {
          totalDelay += f.delay || 67
        }
        const animDuration = Math.max(0.1, totalDelay / 1000)
        const fps = Math.max(1, Math.min(60, Math.round(1000 / (totalDelay / numFrames))))

        // Bucle necesario para cubrir la duración completa del audio (o al menos 3 segundos si no tiene audio)
        const targetDuration = audioPath ? Math.max(audioDuration, 1) : Math.max(animDuration, 3)
        const loopsNeeded = Math.ceil(targetDuration / animDuration)

        const args = [
          '-y',
          '-f', 'rawvideo',
          '-pix_fmt', 'rgba',
          '-s', `${w}x${h}`,
          '-r', String(fps),
          '-i', 'pipe:0'
        ]

        if (audioPath && fs.existsSync(audioPath)) {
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
          args.push(
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v', 'libx264',
            '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart',
            outputPath
          )
        }

        await new Promise((resolve, reject) => {
          const ff = spawn(ffmpegBin, args)
          ff.stderr.on('data', () => {})
          ff.on('error', reject)
          ff.on('close', (code) => {
            if (code === 0) resolve()
            else reject(new Error('FFmpeg exited with code ' + code))
          })

          ;(async () => {
            try {
              const frames = []
              for (let i = 0; i < numFrames; i++) {
                const raw = await img.getFrameData(i)
                frames.push(Buffer.from(raw.buffer || raw))
              }
              for (let loop = 0; loop < loopsNeeded; loop++) {
                for (const buf of frames) {
                  if (!ff.stdin.writable) break
                  ff.stdin.write(buf)
                }
              }
              ff.stdin.end()
            } catch (err) {
              ff.stdin.end()
              reject(err)
            }
          })()
        })

        if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 100) {
          return
        }
      }
    } catch (animErr) {
      console.warn('[TOVID] node-webpmux failed, trying fallback:', animErr?.message)
    }

    // Fallback: ImageMagick convert si estuviese presente en el sistema
    const gifPath = webpPath.replace(/\.webp$/i, '.gif')
    try {
      await execFileAsync('convert', [webpPath, gifPath])
      if (fs.existsSync(gifPath) && fs.statSync(gifPath).size > 100) {
        const args = ['-y']
        if (audioPath && fs.existsSync(audioPath)) {
          args.push(
            '-stream_loop', '-1',
            '-i', gifPath,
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
          args.push(
            '-i', gifPath,
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v', 'libx264',
            '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart',
            outputPath
          )
        }
        await execFileAsync(ffmpegBin, args)
        if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 100) {
          try { fs.unlinkSync(gifPath) } catch {}
          return
        }
      }
    } catch {}
    finally {
      if (fs.existsSync(gifPath)) {
        try { fs.unlinkSync(gifPath) } catch {}
      }
    }
  }

  // 2. WebP estático (o fallback directo a FFmpeg)
  const args = ['-y', '-loop', '1', '-i', webpPath]
  if (audioPath && fs.existsSync(audioPath)) {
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
    args.push(
      '-t', '5',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputPath
    )
  }
  await execFileAsync(ffmpegBin, args)
}

let handler = async (m, { conn, usedPrefix, command }) => {
  const target = m.quoted ? m.quoted : m
  const targetMessage = target?.message || (m.quoted ? m.quoted : null)

  // Detectar sticker o audio objetivo
  let stickerTarget = null
  let audioTarget = null

  const isQuotedSticker =
    target?.mtype === 'stickerMessage' ||
    Boolean(findStickerMessage(targetMessage))

  const isQuotedAudio =
    target?.mtype === 'audioMessage' ||
    Boolean(findAudioMessage(targetMessage))

  if (isQuotedSticker) {
    stickerTarget = target
    // Verificar si el sticker cita un audio
    if (m.quoted?.quoted) {
      const qAudio = findAudioMessage(m.quoted.quoted.message || m.quoted.quoted)
      if (qAudio) audioTarget = qAudio
    }
  } else if (isQuotedAudio && m.quoted?.quoted) {
    // Si el usuario citó una nota de audio que citaba un sticker
    const qSticker = findStickerMessage(m.quoted.quoted.message || m.quoted.quoted)
    if (qSticker) {
      stickerTarget = m.quoted.quoted
      audioTarget = target
    }
  }

  const stickerInfo = findStickerMessage(stickerTarget?.message || stickerTarget) || stickerTarget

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
    let webpBuffer = await descargarBuffer(stickerTarget, conn, 'sticker')
    if (!webpBuffer && stickerInfo) {
      webpBuffer = await descargarBuffer(stickerInfo, conn, 'sticker')
    }

    if (!webpBuffer || !Buffer.isBuffer(webpBuffer) || webpBuffer.length < 10) {
      throw new Error('No se pudo descargar el sticker seleccionado.')
    }

    fs.writeFileSync(webpPath, webpBuffer)

    // Búsqueda exhaustiva del audio
    let audioInfo = audioTarget || findAudioMessage(targetMessage)

    const stickerHash = stickerInfo?.fileSha256
      ? Buffer.from(stickerInfo.fileSha256).toString('base64')
      : null

    // 1. Buscar en caché global de stickers con sonido (__soundStickerCache)
    if (!audioInfo && stickerHash && global.__soundStickerCache?.has(stickerHash)) {
      const cached = global.__soundStickerCache.get(stickerHash)
      if (cached?.audioMessage) audioInfo = cached.audioMessage
      else if (cached?.oggBuffer) audioInfo = { audio: cached.oggBuffer }
      else if (Buffer.isBuffer(cached)) audioInfo = { audio: cached }
    }

    // 2. Buscar en tabla de pendingAudio
    if (!audioInfo && stickerHash && global.__pendingAudioStickers?.has(stickerHash)) {
      const pending = global.__pendingAudioStickers.get(stickerHash)
      if (pending) {
        try {
          audioInfo = proto.Message.AudioMessage.decode(pending)
        } catch {}
      }
    }

    // 3. Buscar tag 1074 en los bytes brutos si están disponibles
    if (!audioInfo && targetMessage) {
      for (const val of Object.values(targetMessage)) {
        if (Buffer.isBuffer(val)) {
          const extracted = extractAudioFromTag1074(val)
          if (extracted) {
            audioInfo = extracted
            break
          }
        }
      }
    }

    // 4. Si el mensaje citado cita a otro mensaje con audio
    if (!audioInfo && m.quoted?.quoted) {
      audioInfo = findAudioMessage(m.quoted.quoted.message || m.quoted.quoted)
    }

    let hasAudio = false
    if (audioInfo) {
      let audioBuffer = null

      if (audioInfo.audio && Buffer.isBuffer(audioInfo.audio)) {
        audioBuffer = audioInfo.audio
      } else if (Buffer.isBuffer(audioInfo)) {
        audioBuffer = audioInfo
      } else if (audioInfo.url || audioInfo.directPath) {
        audioBuffer = await descargarBuffer(audioInfo, conn, 'audio')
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
  convertirStickerAVideo,
  installMessageDecodePatch
}
export default handler
