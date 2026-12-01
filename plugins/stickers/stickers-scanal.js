import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  downloadMediaMessage,
  downloadContentFromMessage,
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent
} from '@whiskeysockets/baileys'

const execFileAsync = promisify(execFile)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tmp = path.join(process.cwd(), 'tmp')

if (!fs.existsSync(tmp)) {
  fs.mkdirSync(tmp, { recursive: true })
}

const MAX_SECONDS = 10
const MAX_STICKER_SIZE = 1000 * 1024
const AUDIO_MIMETYPE = 'audio/ogg; codecs=opus'

const pendingAudio = (global.__pendingAudioStickers = global.__pendingAudioStickers || new Map())
const PATCHED = Symbol.for('yuta.soundSticker.message134.patched')

if (!global.scanalSessions) {
  global.scanalSessions = new Map()
}
const SCANAL_SESIONES = global.scanalSessions

function limpiarSesionesScanal() {
  const ahora = Date.now()
  for (const [clave, sesion] of SCANAL_SESIONES.entries()) {
    if (ahora - sesion.creadoEn > 3 * 60 * 1000) {
      SCANAL_SESIONES.delete(clave)
    }
  }
}

const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage'
]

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
    return 'ffmpeg'
  }
}

function encodeVarint(value) {
  const bytes = []
  let n = BigInt(value)

  while (n > 127n) {
    bytes.push(Number(n & 127n) | 128)
    n >>= 7n
  }

  bytes.push(Number(n))
  return Buffer.from(bytes)
}

function encodeLengthDelimited(field, data) {
  return Buffer.concat([
    encodeVarint((field << 3) | 2),
    encodeVarint(data.length),
    data
  ])
}

function getChannelCode(url) {
  try {
    const raw = String(url || '').trim()
    const match = raw.match(/(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([a-zA-Z0-9]+)/i)
    if (match) return match[1]
    if (/^[a-zA-Z0-9]{20,32}$/.test(raw) && !raw.includes('@')) return raw
    return null
  } catch {
    return null
  }
}

function findVideo(message, depth = 0) {
  if (!message || depth > 10) return null

  if (message.videoMessage) {
    return message.videoMessage
  }

  for (const wrapper of WRAPPERS) {
    const nested = message[wrapper]?.message
    if (!nested) continue

    const result = findVideo(nested, depth + 1)
    if (result) return result
  }

  return null
}

function findAudio(message, depth = 0) {
  if (!message || depth > 10) return null

  if (message.audioMessage) {
    return message.audioMessage
  }

  for (const wrapper of WRAPPERS) {
    const nested = message[wrapper]?.message
    if (!nested) continue

    const result = findAudio(nested, depth + 1)
    if (result) return result
  }

  return null
}

function findImageOrSticker(message, depth = 0) {
  if (!message || depth > 10) return null

  if (message.stickerMessage) {
    return message.stickerMessage
  }
  if (message.imageMessage) {
    return message.imageMessage
  }

  for (const wrapper of WRAPPERS) {
    const nested = message[wrapper]?.message
    if (!nested) continue

    const result = findImageOrSticker(nested, depth + 1)
    if (result) return result
  }

  return null
}

function getContext(message) {
  if (!message) return null

  if (message.extendedTextMessage?.contextInfo) {
    return message.extendedTextMessage.contextInfo
  }

  for (const wrapper of WRAPPERS) {
    const nested = message[wrapper]?.message
    const result = getContext(nested)

    if (result) return result
  }

  return null
}

async function descargarCualquierMedia(mediaObj, sock, tipo = 'video') {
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
      { reuploadRequest: sock?.updateMediaMessage }
    )
    if (Buffer.isBuffer(b) && b.length > 0) return b
  } catch {}

  const raw =
    mediaObj.msg ||
    mediaObj.message?.videoMessage ||
    mediaObj.message?.audioMessage ||
    mediaObj.message?.imageMessage ||
    mediaObj.message?.stickerMessage ||
    mediaObj

  if (raw && (raw.url || raw.directPath)) {
    try {
      const stream = await downloadContentFromMessage(raw, tipo)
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

function installAudioPatch() {
  const Message = proto.Message

  if (Message.encode[PATCHED]) return

  const originalEncode = Message.encode

  function patchedEncode(message, writer) {
    const sticker = message?.stickerMessage

    if (!sticker?.fileSha256) {
      return originalEncode.call(this, message, writer)
    }

    const hash = Buffer
      .from(sticker.fileSha256)
      .toString('base64')

    const audioBytes = pendingAudio.get(hash)

    if (!audioBytes) {
      return originalEncode.call(this, message, writer)
    }

    const normalMessage = { ...message }
    delete normalMessage.stickerMessage

    const result = originalEncode.call(
      this,
      normalMessage,
      writer
    )

    const stickerBytes = proto.Message.StickerMessage
      .encode(sticker)
      .finish()

    const stickerWithAudio = Buffer.concat([
      stickerBytes,
      encodeVarint(192),
      encodeVarint(0),
      encodeLengthDelimited(26, audioBytes)
    ])

    const innerMessage = encodeLengthDelimited(
      26,
      stickerWithAudio
    )

    const wrapper = encodeLengthDelimited(
      1,
      innerMessage
    )

    result.uint32(1074).bytes(wrapper)

    return result
  }

  patchedEncode[PATCHED] = true
  Message.encode = patchedEncode
}

async function probeVideo(file, ffmpegBin) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type',
      '-of', 'json',
      file
    ])

    const data = JSON.parse(stdout)
    const duration = Number(data.format?.duration)

    const hasVideo = data.streams?.some(
      stream => stream.codec_type === 'video'
    )

    const hasAudio = data.streams?.some(
      stream => stream.codec_type === 'audio'
    )

    if (!hasVideo) {
      throw new Error('El archivo no contiene video.')
    }

    if (!hasAudio) {
      throw new Error('El video no contiene audio.')
    }

    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('No se pudo detectar la duración.')
    }

    return Math.min(duration, MAX_SECONDS)
  } catch (err) {
    if (err.message?.includes('El archivo no contiene') || err.message?.includes('El video no contiene')) {
      throw err
    }

    // Fallback utilizando ffmpeg si ffprobe no está instalado
    try {
      await execFileAsync(ffmpegBin, ['-i', file])
    } catch (ffmpegErr) {
      const errStr = (ffmpegErr?.stderr || ffmpegErr?.stdout || ffmpegErr?.message || '').toString()
      const hasVideo = /Stream #\d+:\d+.*Video:/i.test(errStr)
      const hasAudio = /Stream #\d+:\d+.*Audio:/i.test(errStr)

      if (!hasVideo) {
        throw new Error('El archivo no contiene video.')
      }

      if (!hasAudio) {
        throw new Error('El video no contiene audio.')
      }

      const durMatch = errStr.match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/i)
      if (durMatch) {
        const h = parseFloat(durMatch[1]) || 0
        const m = parseFloat(durMatch[2]) || 0
        const s = parseFloat(durMatch[3]) || 0
        const duration = h * 3600 + m * 60 + s
        return Math.min(Math.max(duration, 1), MAX_SECONDS)
      }
    }

    return MAX_SECONDS
  }
}

async function convertVideo(input, webpPath, oggPath, duration, ffmpegBin, style = 'normal') {
  const presets = [
    { fps: 12, quality: 55, scale: 512 },
    { fps: 12, quality: 45, scale: 512 },
    { fps: 10, quality: 40, scale: 480 },
    { fps: 8, quality: 35, scale: 448 },
    { fps: 8, quality: 30, scale: 416 },
    { fps: 6, quality: 28, scale: 384 }
  ]

  let stickerSize = 0
  let completed = false
  const isCrop = style === 'crop' || style === 'cuadrado' || style === true

  for (const preset of presets) {
    const vf = isCrop
      ? `fps=${preset.fps},scale=${preset.scale}:${preset.scale}:force_original_aspect_ratio=increase,crop=${preset.scale}:${preset.scale}`
      : `fps=${preset.fps},scale=${preset.scale}:${preset.scale}:force_original_aspect_ratio=decrease,pad=${preset.scale}:${preset.scale}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`

    await execFileAsync(ffmpegBin, [
      '-y',
      '-i', input,
      '-t', String(duration),
      '-an',
      '-vf', vf,
      '-c:v', 'libwebp',
      '-lossless', '0',
      '-q:v', String(preset.quality),
      '-compression_level', '6',
      '-loop', '0',
      '-f', 'webp',
      webpPath
    ])

    stickerSize = fs.statSync(webpPath).size

    if (stickerSize <= MAX_STICKER_SIZE) {
      completed = true
      break
    }
  }

  if (!completed) {
    throw new Error(
      `No se pudo comprimir el sticker. Tamaño: ${Math.round(stickerSize / 1024)} KB`
    )
  }

  if (oggPath) {
    await execFileAsync(ffmpegBin, [
      '-y',
      '-i', input,
      '-map', '0:a:0',
      '-t', String(duration),
      '-vn',
      '-af', 'aresample=48000:async=1:first_pts=0',
      '-c:a', 'libopus',
      '-b:a', '48k',
      '-vbr', 'on',
      '-compression_level', '10',
      '-ar', '48000',
      '-ac', '1',
      '-application', 'audio',
      '-frame_duration', '20',
      '-map_metadata', '-1',
      '-f', 'ogg',
      oggPath
    ])
  }

  return {
    webp: fs.readFileSync(webpPath),
    ogg: oggPath && fs.existsSync(oggPath) ? fs.readFileSync(oggPath) : null
  }
}

async function convertVisualToSticker(inputVisual, webpPath, ffmpegBin, style = 'normal') {
  const isCrop = style === 'crop' || style === 'cuadrado' || style === true
  const vf = isCrop
    ? 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512'
    : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000'

  await execFileAsync(ffmpegBin, [
    '-y',
    '-i', inputVisual,
    '-vf', vf,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-q:v', '75',
    '-f', 'webp',
    webpPath
  ])
  return fs.readFileSync(webpPath)
}

async function convertAudio(inputAudio, oggPath, duration, ffmpegBin) {
  const maxDur = Math.min(Math.max(Number(duration) || 10, 1), 60)
  await execFileAsync(ffmpegBin, [
    '-y',
    '-i', inputAudio,
    '-t', String(maxDur),
    '-vn',
    '-af', 'aresample=48000:async=1:first_pts=0',
    '-c:a', 'libopus',
    '-b:a', '48k',
    '-vbr', 'on',
    '-compression_level', '10',
    '-ar', '48000',
    '-ac', '1',
    '-application', 'audio',
    '-frame_duration', '20',
    '-map_metadata', '-1',
    '-f', 'ogg',
    oggPath
  ])
  return fs.readFileSync(oggPath)
}

async function createWaveform(oggPath, ffmpegBin) {
  const { stdout } = await execFileAsync(ffmpegBin, [
    '-v', 'error',
    '-i', oggPath,
    '-map', '0:a:0',
    '-f', 's16le',
    '-acodec', 'pcm_s16le',
    '-ac', '1',
    '-ar', '8000',
    'pipe:1'
  ], {
    encoding: 'buffer',
    maxBuffer: 10 * 1024 * 1024
  })

  const pcm = stdout
  const bars = 64
  const samples = Math.floor(pcm.length / 2)
  const values = new Array(bars).fill(0)

  if (!samples) return Buffer.from(values)

  for (let bar = 0; bar < bars; bar++) {
    const start = Math.floor(bar * samples / bars)
    const end = Math.floor((bar + 1) * samples / bars)

    let sum = 0

    for (let i = start; i < end; i++) {
      sum += Math.abs(pcm.readInt16LE(i * 2))
    }

    values[bar] = end > start
      ? sum / (end - start)
      : 0
  }

  const peak = Math.max(...values) || 1

  return Buffer.from(
    values.map(value =>
      Math.max(0, Math.min(100, Math.round(value / peak * 100)))
    )
  )
}

async function getAudioDuration(oggPath, ffmpegBin) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      oggPath
    ])
    const d = Math.ceil(Number(stdout.trim()) || 1)
    if (d > 0) return Math.max(1, d)
  } catch {}

  try {
    await execFileAsync(ffmpegBin, ['-i', oggPath])
  } catch (err) {
    const errStr = (err?.stderr || err?.stdout || '').toString()
    const match = errStr.match(/Duration:\s*(\d+):(\d+):(\d+\.?\d*)/i)
    if (match) {
      const h = parseFloat(match[1]) || 0
      const m = parseFloat(match[2]) || 0
      const s = parseFloat(match[3]) || 0
      return Math.max(1, Math.ceil(h * 3600 + m * 60 + s))
    }
  }

  return 1
}

async function addExif(webpBuffer, packname, author) {
  const packName = packname || global.packsticker || global.wm || 'Shadow Bot'
  const authorName = author || global.dev || 'yosue'

  try {
    const webp = await import('node-webpmux').then(m => m.default || m).catch(() => null)
    if (webp) {
      const img = new webp.Image()
      const stickerPackId = crypto.randomBytes(32).toString('hex')
      const json = {
        'sticker-pack-id': stickerPackId,
        'sticker-pack-name': packName,
        'sticker-pack-publisher': authorName,
        'emojis': ['🔊', '🎄']
      }
      const exifAttr = Buffer.from([
        0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x16, 0x00, 0x00, 0x00
      ])
      const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
      const exif = Buffer.concat([exifAttr, jsonBuffer])
      exif.writeUIntLE(jsonBuffer.length, 14, 4)
      await img.load(webpBuffer)
      img.exif = exif
      return await img.save(null)
    }
  } catch {}

  try {
    const stickerPackId = crypto.randomBytes(32).toString('hex')
    const json = {
      'sticker-pack-id': stickerPackId,
      'sticker-pack-name': packName,
      'sticker-pack-publisher': authorName,
      'emojis': ['🔊', '🎄']
    }
    const exifAttr = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ])
    const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
    const exif = Buffer.concat([exifAttr, jsonBuffer])
    exif.writeUIntLE(jsonBuffer.length, 14, 4)

    const exifIndex = webpBuffer.indexOf(Buffer.from('EXIF'))
    if (exifIndex !== -1) {
      const oldExifSize = webpBuffer.readUInt32LE(exifIndex + 4)
      const padding = oldExifSize % 2 === 1 ? 1 : 0
      const before = webpBuffer.slice(0, exifIndex - 4)
      const after = webpBuffer.slice(exifIndex + 8 + oldExifSize + padding)
      const exifChunkId = Buffer.from('EXIF')
      const exifSize = Buffer.alloc(4)
      exifSize.writeUInt32LE(exif.length)
      const pad = exif.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0)
      const newChunk = Buffer.concat([exifChunkId, exifSize, exif, pad])
      const total = Buffer.concat([before, newChunk, after])
      total.writeUInt32LE(total.length - 8, 4)
      return total
    }

    const riffHeader = webpBuffer.slice(0, 4)
    const webpSignature = webpBuffer.slice(8, 12)
    const webpData = webpBuffer.slice(12)
    const exifChunkId = Buffer.from('EXIF')
    const exifSize = Buffer.alloc(4)
    exifSize.writeUInt32LE(exif.length)
    const pad = exif.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0)
    const exifChunk = Buffer.concat([exifChunkId, exifSize, exif, pad])
    const newWebpData = Buffer.concat([webpData, exifChunk])
    const newFileSize = Buffer.alloc(4)
    newFileSize.writeUInt32LE(4 + newWebpData.length)
    return Buffer.concat([riffHeader, newFileSize, webpSignature, newWebpData])
  } catch {
    return webpBuffer
  }
}

function modificarProto(protoRef) {
  if (!protoRef?.Message?.StickerMessage) return

  const camposRequeridos = [
    { name: 'accessibilityLabel', id: 22, type: 'string' },
    { name: 'sound', id: 34, type: 'bytes' },
    { name: 'audioMessage', id: 26, type: '.proto.Message.AudioMessage' }
  ]

  for (const campo of camposRequeridos) {
    if (protoRef.Message.StickerMessage.fields) {
      const yaExiste = protoRef.Message.StickerMessage.fields[campo.name]
      if (!yaExiste) {
        protoRef.Message.StickerMessage.fields[campo.name] = {
          type: campo.type,
          id: campo.id
        }
      }
    }
  }

  const sm = protoRef.Message.StickerMessage
  if (sm && !sm._audioStickerPatched) {
    const origEncode = sm.encode
    if (typeof origEncode === 'function') {
      sm.encode = function (m, w) {
        const writer = origEncode.call(this, m, w)
        if (m?.audioMessage != null && protoRef.Message.AudioMessage) {
          protoRef.Message.AudioMessage.encode(m.audioMessage, writer.uint32(210).fork()).ldelim()
        }
        if (m?.sound != null && m.sound.length > 0 && m.sound.length <= 1024) {
          writer.uint32(274).bytes(m.sound)
        }
        if (m?.accessibilityLabel != null) {
          writer.uint32(178).string(m.accessibilityLabel)
        }
        return writer
      }
    }

    const origFromObject = sm.fromObject
    if (typeof origFromObject === 'function') {
      sm.fromObject = function (d, n) {
        const res = origFromObject.call(this, d, n)
        if (d?.audioMessage != null) res.audioMessage = d.audioMessage
        if (d?.sound != null) res.sound = d.sound
        if (d?.accessibilityLabel != null) res.accessibilityLabel = d.accessibilityLabel
        return res
      }
    }

    sm._audioStickerPatched = true
  }
}

async function createSoundSticker(
  sock,
  channelId,
  webpBuffer,
  oggBuffer,
  oggPath,
  ffmpegBin,
  packname,
  author
) {
  installAudioPatch()
  modificarProto(proto)

  if (!sock.waUploadToServer) {
    throw new Error(
      'No existe waUploadToServer en esta versión de Baileys.'
    )
  }

  const packName = packname || global.packsticker || global.wm || 'Shadow Bot'
  const authorName = author || global.dev || 'yosue'
  const descripcionSticker = `${packName} • ${authorName}`

  const stickerConExif = await addExif(webpBuffer, packName, authorName)

  const uploadFn = async (readStream, opts = {}) => {
    return await sock.waUploadToServer(readStream, {
      ...opts,
      newsletter: true
    })
  }

  const uploadedAudio = await prepareWAMessageMedia(
    {
      audio: oggBuffer,
      mimetype: AUDIO_MIMETYPE,
      ptt: false
    },
    {
      upload: uploadFn,
      jid: channelId
    }
  )

  const audio = uploadedAudio?.audioMessage

  if (!audio) {
    throw new Error('Baileys no devolvió audioMessage.')
  }

  if (!audio.directPath || !audio.fileSha256) {
    throw new Error(
      'Faltan los datos esenciales de la subida del audio.'
    )
  }

  const uploadedSticker = await prepareWAMessageMedia(
    {
      sticker: stickerConExif,
      isAnimated: true
    },
    {
      upload: uploadFn,
      jid: channelId
    }
  )

  const sticker = uploadedSticker?.stickerMessage

  if (!sticker?.fileSha256 || !sticker?.directPath) {
    throw new Error(
      'La subida del sticker no devolvió los datos necesarios.'
    )
  }

  const waveform = await createWaveform(oggPath, ffmpegBin)
  const seconds = await getAudioDuration(oggPath, ffmpegBin)

  const audioMessage = proto.Message.AudioMessage.create({
    url: audio.url || undefined,
    mimetype: AUDIO_MIMETYPE,
    fileSha256: audio.fileSha256,
    fileLength: audio.fileLength,
    seconds,
    ptt: false,
    mediaKey: audio.mediaKey || undefined,
    fileEncSha256: audio.fileEncSha256,
    directPath: audio.directPath,
    mediaKeyTimestamp: audio.mediaKeyTimestamp ||
      Math.floor(Date.now() / 1000),
    waveform
  })

  const audioBytes = proto.Message.AudioMessage
    .encode(audioMessage)
    .finish()

  sticker.isAnimated = true
  sticker.accessibilityLabel = descripcionSticker
  sticker.emojis = '🔊'

  const hash = Buffer
    .from(sticker.fileSha256)
    .toString('base64')

  pendingAudio.set(hash, audioBytes)
  global.__soundStickerCache = global.__soundStickerCache || new Map()
  global.__soundStickerCache.set(hash, {
    audioMessage,
    oggBuffer,
    timestamp: Date.now()
  })

  try {
    const generated = generateWAMessageFromContent(
      channelId,
      {
        stickerMessage: sticker
      },
      {
        userJid: sock.user?.id || sock.user?.jid
      }
    )

    if (!generated?.message || !generated?.key?.id) {
      throw new Error('No se pudo construir el mensaje.')
    }

    if (generated.message?.stickerMessage) {
      generated.message.stickerMessage.accessibilityLabel = descripcionSticker
      generated.message.stickerMessage.emojis = '🔊'
    }

    await sock.relayMessage(
      channelId,
      generated.message,
      {
        messageId: generated.key.id
      }
    )

    return generated.key.id

  } finally {
    pendingAudio.delete(hash)
  }
}

let handler = async (m, extra = {}) => {
  limpiarSesionesScanal()

  const sock = extra.conn || extra.sock || global.conn
  const args = extra.args || []
  const usedPrefix = extra.usedPrefix || '.'
  const command = extra.command || 'scanal'

  const remitente = m.sender || m.chat
  const claveSesion = `${m.chat}_${remitente}`
  let sesion = SCANAL_SESIONES.get(claveSesion)

  const rawArgs = Array.isArray(args) ? args : String(args || '').split(/\s+/)
  const rawOpt = (rawArgs[0] || '').toLowerCase().trim().replace(/^--?/, '')

  // 1. Cancelar sesión activa
  if (['cancelar', 'cancel'].includes(rawOpt)) {
    if (SCANAL_SESIONES.has(claveSesion)) {
      SCANAL_SESIONES.delete(claveSesion)
      return m.reply('📢❌ _Sesión de sticker para canal cancelada con éxito._')
    }
    return m.reply('ℹ️ No tienes ninguna sesión de .scanal activa.')
  }

  const isCropArg = rawArgs.some(arg => ['crop', 'c', 'cuadrado', '--crop', '-c'].includes(arg.toLowerCase().trim()))
  const isCrop = isCropArg || Boolean(sesion?.isCrop)

  // 2. Resolver enlace o JID del canal
  let channelUrl = rawArgs.find(arg => getChannelCode(arg) || arg.includes('@newsletter'))

  if (!channelUrl && sesion?.channelUrl) {
    channelUrl = sesion.channelUrl
  }

  if (!channelUrl && global.idcanal) {
    channelUrl = global.idcanal
  }

  // 3. Detectar contenido multimedia
  const message = m.message || {}
  const context = getContext(message) || (m.quoted ? m.quoted : null)
  const quoted = context?.quotedMessage || (m.quoted ? m.quoted.message : null)

  const directVideo = findVideo(message)
  const quotedVideo = findVideo(quoted) || (m.quoted?.mtype === 'videoMessage' ? m.quoted : null)
  const videoObj = directVideo || quotedVideo

  const directAudio = findAudio(message)
  const quotedAudio = findAudio(quoted) || (m.quoted?.mtype === 'audioMessage' ? m.quoted : null)
  const audioObj = directAudio || quotedAudio

  const directImgSticker = findImageOrSticker(message)
  const quotedImgSticker = findImageOrSticker(quoted) || (['imageMessage', 'stickerMessage'].includes(m.quoted?.mtype) ? m.quoted : null)
  const visualObj = videoObj || directImgSticker || quotedImgSticker

  if (!channelUrl) {
    return m.reply(
      `📌 *[ STICKER CON AUDIO PARA CANALES ]*\n\n` +
      `Debes proporcionar el enlace o ID del canal de WhatsApp.\n\n` +
      `*Uso normal:* \`${usedPrefix + command} https://whatsapp.com/channel/ID\`\n` +
      `*Uso cuadrado (crop):* \`${usedPrefix + command} https://whatsapp.com/channel/ID crop\`\n\n` +
      `👉 *Modos de uso:*\n` +
      `📹 *1. Modo directo:* Responde a un video con audio.\n` +
      `🎴 *2. Modo separado (2 pasos):*\n` +
      `   • 1️⃣ Responde a una *Imagen, Sticker o Video* con \`${usedPrefix + command} [canal] [crop]\`\n` +
      `   • 2️⃣ Luego responde al *Audio / Nota de voz* con \`${usedPrefix + command}\`\n` +
      `   _(También funciona primero el audio y luego la imagen/sticker)_`
    )
  }

  if (!sesion && !videoObj && !audioObj && !visualObj) {
    return m.reply(
      `⚠️ *No se detectó ningún medio multimedia.*\n\n` +
      `👉 Responde a un *Video con audio* para enviarlo directo, o responde a una *Imagen/Sticker* o *Audio* para enviarlos por separado usando:\n` +
      `\`${usedPrefix + command} ${channelUrl}\``
    )
  }

  await m.react?.('⏳').catch(() => null)

  let canalId = channelUrl
  let canalName = sesion?.canalName || 'Canal Oficial'

  if (channelUrl.includes('@newsletter')) {
    canalId = channelUrl
    try {
      const meta = await sock.newsletterMetadata('jid', canalId).catch(() => null)
      if (meta?.name) canalName = meta.name
    } catch {}
  } else {
    const channelCode = getChannelCode(channelUrl)
    if (!channelCode) {
      throw new Error('Enlace de canal de WhatsApp no válido.')
    }
    const metadata = await sock.newsletterMetadata('invite', channelCode).catch(() => null)
    if (!metadata?.id) {
      throw new Error('No se pudo obtener el ID del canal. Verifica que el enlace sea correcto y que el bot sea administrador.')
    }
    canalId = metadata.id
    canalName = metadata.name || metadata.id
  }

  const id = crypto.randomBytes(8).toString('hex')
  const inputVisual = path.join(tmp, `scanal_v_${id}.tmp`)
  const inputAudio = path.join(tmp, `scanal_a_${id}.tmp`)
  const webpPath = path.join(tmp, `scanal_${id}.webp`)
  const oggPath = path.join(tmp, `scanal_${id}.ogg`)

  const ffmpegBin = await obtenerRutaFfmpeg()

  try {
    // CASO 1: MODO DIRECTO (1 solo paso cuando el objetivo es un video)
    if (!sesion && videoObj) {
      const rawTarget = directVideo ? m : (m.quoted || { message: quoted })
      const videoBuffer = await descargarCualquierMedia(rawTarget, sock, 'video')

      if (!videoBuffer?.length) {
        throw new Error('No se pudo descargar el video.')
      }

      fs.writeFileSync(inputVisual, videoBuffer)

      let duration = MAX_SECONDS
      let hasAudioTrack = true
      try {
        duration = await probeVideo(inputVisual, ffmpegBin)
      } catch (probeErr) {
        if (probeErr.message?.includes('no contiene audio')) {
          hasAudioTrack = false
        } else {
          throw probeErr
        }
      }

      // Si el video tiene audio, se publica directamente al canal en 1 solo paso
      if (hasAudioTrack) {
        const converted = await convertVideo(
          inputVisual,
          webpPath,
          oggPath,
          duration,
          ffmpegBin,
          isCrop ? 'crop' : 'normal'
        )

        const packName = global.packsticker || global.wm || 'Shadow Bot'
        const authorName = global.dev || 'yosue'

        const messageId = await createSoundSticker(
          sock,
          canalId,
          converted.webp,
          converted.ogg,
          oggPath,
          ffmpegBin,
          packName,
          authorName
        )

        await m.react?.('✅').catch(() => null)

        return m.reply(
          `✅ *¡Sticker con audio publicado en el canal!*\n\n` +
          `📢 *Canal:* ${canalName}\n` +
          `📐 *Formato:* ${isCrop ? 'Cuadrado (recorte 1:1)' : 'Normal (proporcional)'}\n` +
          `🆔 *ID del Mensaje:* ${messageId}`
        )
      }

      // Si el video no tiene audio, guardamos el video como paso 1
      SCANAL_SESIONES.set(claveSesion, {
        bufferVisual: videoBuffer,
        tipoVisual: 'video',
        bufferAudio: null,
        isCrop,
        channelUrl,
        canalId,
        canalName,
        creadoEn: Date.now()
      })

      await m.react?.('📢').catch(() => null)
      return m.reply(
        `📢 *[ STICKER PARA CANAL • PASO 1/2 ]*\n\n` +
        `✅ Guardé tu *Video* (sin audio) para el canal *${canalName}*.\n\n` +
        `👉 Ahora responde a un *Audio / Nota de voz* usando el comando:\n` +
        `\`${usedPrefix + command}\`\n\n` +
        `_Tienes 3 minutos. Usa \`${usedPrefix + command} cancelar\` para anular._`
      )
    }

    // CASO 2: PASO 1 (Sin sesión previa) - Guardar Imagen/Sticker o Audio
    if (!sesion) {
      if (visualObj && !audioObj) {
        const rawTarget = m.quoted ? m.quoted : m
        const isSticker = m.quoted?.mtype === 'stickerMessage' || Boolean(directImgSticker?.mimetype?.includes('webp'))
        const visualBuffer = await descargarCualquierMedia(rawTarget, sock, isSticker ? 'sticker' : 'image')

        if (!visualBuffer?.length) {
          throw new Error('No se pudo descargar la imagen/sticker.')
        }

        SCANAL_SESIONES.set(claveSesion, {
          bufferVisual: visualBuffer,
          tipoVisual: isSticker ? 'sticker' : 'image',
          bufferAudio: null,
          isCrop,
          channelUrl,
          canalId,
          canalName,
          creadoEn: Date.now()
        })

        await m.react?.('📢').catch(() => null)
        return m.reply(
          `📢 *[ STICKER PARA CANAL • PASO 1/2 ]*\n\n` +
          `✅ Guardé tu *${isSticker ? 'Sticker' : 'Imagen'}* para el canal *${canalName}*.\n\n` +
          `👉 Ahora responde a un *Audio / Nota de voz* usando el comando:\n` +
          `\`${usedPrefix + command}\`\n\n` +
          `_Tienes 3 minutos. Usa \`${usedPrefix + command} cancelar\` para anular._`
        )
      }

      if (audioObj) {
        const rawTarget = directAudio ? m : (m.quoted || { message: quoted })
        const audioBuffer = await descargarCualquierMedia(rawTarget, sock, 'audio')

        if (!audioBuffer?.length) {
          throw new Error('No se pudo descargar el audio.')
        }

        SCANAL_SESIONES.set(claveSesion, {
          bufferVisual: null,
          tipoVisual: null,
          bufferAudio: audioBuffer,
          isCrop,
          channelUrl,
          canalId,
          canalName,
          creadoEn: Date.now()
        })

        await m.react?.('📢').catch(() => null)
        return m.reply(
          `📢 *[ STICKER PARA CANAL • PASO 1/2 ]*\n\n` +
          `✅ Guardé tu *Audio / Nota de voz* para el canal *${canalName}*.\n\n` +
          `👉 Ahora responde a una *Imagen, Sticker o Video* usando el comando:\n` +
          `\`${usedPrefix + command}\`\n\n` +
          `_Tienes 3 minutos. Usa \`${usedPrefix + command} cancelar\` para anular._`
        )
      }
    }

    // CASO 3: PASO 2 (Completando sesión activa)
    if (sesion) {
      if (sesion.bufferVisual && !sesion.bufferAudio) {
        if (!audioObj) {
          return m.reply(
            `⚠️ Ya guardé tu imagen/sticker.\n\n` +
            `👉 Ahora debes responder a un *Audio / Nota de voz* con:\n` +
            `\`${usedPrefix + command}\`\n\n` +
            `_O escribe \`${usedPrefix + command} cancelar\` para anular._`
          )
        }

        const rawTarget = directAudio ? m : (m.quoted || { message: quoted })
        const audioBuffer = await descargarCualquierMedia(rawTarget, sock, 'audio')

        if (!audioBuffer?.length) {
          throw new Error('No se pudo descargar el audio.')
        }

        sesion.bufferAudio = audioBuffer
      } else if (sesion.bufferAudio && !sesion.bufferVisual) {
        if (!visualObj) {
          return m.reply(
            `⚠️ Ya guardé tu audio.\n\n` +
            `👉 Ahora debes responder a una *Imagen, Sticker o Video* con:\n` +
            `\`${usedPrefix + command}\`\n\n` +
            `_O escribe \`${usedPrefix + command} cancelar\` para anular._`
          )
        }

        const rawTarget = m.quoted ? m.quoted : m
        const isVid = Boolean(videoObj)
        const isStk = m.quoted?.mtype === 'stickerMessage' || Boolean(directImgSticker?.mimetype?.includes('webp'))
        const visualBuffer = await descargarCualquierMedia(rawTarget, sock, isVid ? 'video' : (isStk ? 'sticker' : 'image'))

        if (!visualBuffer?.length) {
          throw new Error('No se pudo descargar la imagen/sticker/video.')
        }

        sesion.bufferVisual = visualBuffer
        sesion.tipoVisual = isVid ? 'video' : (isStk ? 'sticker' : 'image')
      }

      SCANAL_SESIONES.delete(claveSesion)

      fs.writeFileSync(inputVisual, sesion.bufferVisual)
      fs.writeFileSync(inputAudio, sesion.bufferAudio)

      const finalCrop = isCropArg || sesion.isCrop
      const styleName = finalCrop ? 'crop' : 'normal'

      let webpBuf = null
      if (sesion.tipoVisual === 'video') {
        const dummyOgg = path.join(tmp, `dummy_${id}.ogg`)
        const converted = await convertVideo(inputVisual, webpPath, dummyOgg, MAX_SECONDS, ffmpegBin, styleName)
        webpBuf = converted.webp
        if (fs.existsSync(dummyOgg)) try { fs.unlinkSync(dummyOgg) } catch {}
      } else {
        webpBuf = await convertVisualToSticker(inputVisual, webpPath, ffmpegBin, styleName)
      }

      const oggBuf = await convertAudio(inputAudio, oggPath, MAX_SECONDS, ffmpegBin)

      const packName = global.packsticker || global.wm || 'Shadow Bot'
      const authorName = global.dev || 'yosue'

      const messageId = await createSoundSticker(
        sock,
        canalId,
        webpBuf,
        oggBuf,
        oggPath,
        ffmpegBin,
        packName,
        authorName
      )

      await m.react?.('✅').catch(() => null)

      return m.reply(
        `✅ *¡Sticker con audio publicado en el canal!*\n\n` +
        `📢 *Canal:* ${canalName}\n` +
        `📐 *Formato:* ${finalCrop ? 'Cuadrado (recorte 1:1)' : 'Normal (proporcional)'}\n` +
        `🆔 *ID del Mensaje:* ${messageId}`
      )
    }

  } catch (error) {
    console.error('[SCANAL ERROR]:', error)
    await m.react?.('❌').catch(() => null)
    return m.reply(`❌ No se pudo publicar el sticker con audio:\n> ${error.message || error}`)

  } finally {
    for (const file of [inputVisual, inputAudio, webpPath, oggPath]) {
      try {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file)
        }
      } catch (error) {
        console.error('[SCANAL] Error eliminando temporal:', error)
      }
    }
  }
}

handler.run = async ({ sock, from, msg, args, react, reply }) => {
  const fakeM = {
    chat: from,
    sender: from,
    message: msg?.message,
    quoted: msg?.quoted,
    reply: (t) => reply(typeof t === 'string' ? { text: t } : t),
    react: (r) => react(r)
  }
  return await handler(fakeM, { sock, args })
}

handler.help = ['scanal <enlace de canal> [crop]']
handler.tags = ['stickers', 'owner']
handler.command = ['scanal', 'stickercanal', 'sc']
handler.owner = true

const run = handler.run

export {
  createSoundSticker,
  convertVideo,
  convertVisualToSticker,
  convertAudio,
  probeVideo,
  createWaveform,
  installAudioPatch,
  addExif,
  run
}
export default handler
