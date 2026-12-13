import axios from 'axios'
import FormData from 'form-data'
import sharp from 'sharp'
import { fileTypeFromBuffer } from 'file-type'

const HD_URL = 'https://dixhub.one/v1/hd'
const HD_KEY = 'dix_4jqvfkj1g3c9'
const TIMEOUT = 120_000

function esImagenBuf(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 200) return false
  if (buf[0] === 0xff && buf[1] === 0xd8) return true
  if (buf[0] === 0x89 && buf[1] === 0x50) return true
  if (buf[0] === 0x52 && buf[1] === 0x49) return true
  if (buf.length > 12 && buf[8] === 0x57 && buf[9] === 0x45) return true
  return false
}

async function bajarImagen(m) {
  const q = m.quoted ? m.quoted : m
  const mime = q.mimetype || q.msg?.mimetype || q.mediaType || ''
  const esImg =
    /image/.test(mime) ||
    q.mtype === 'imageMessage' ||
    m.mtype === 'imageMessage' ||
    !!q.image ||
    !!(q.msg && q.msg.mimetype && /image/.test(q.msg.mimetype))

  if (!esImg && !q.download) return { error: 'noimg' }

  let buffer = null
  try { if (typeof q.download === 'function') buffer = await q.download() } catch {}
  if (!buffer && m.quoted && typeof m.quoted.download === 'function') {
    try { buffer = await m.quoted.download() } catch {}
  }
  if (!buffer && typeof m.download === 'function') {
    try { buffer = await m.download() } catch {}
  }
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 32) return { error: 'nodata' }
  return { buffer, mime }
}

function walkUrls(val, acc = []) {
  if (typeof val === 'string') {
    if (/^https?:\/\//i.test(val)) acc.push(val)
    else if (val.startsWith('data:image')) acc.push(val)
    return acc
  }
  if (Array.isArray(val)) {
    for (const v of val) walkUrls(v, acc)
    return acc
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'string' && v.length > 80 && !v.startsWith('http') && !v.startsWith('data:') && /^[\w+/=]+$/.test(v.slice(0, 80))) {
        acc.push({ b64: v, key: k })
      } else walkUrls(v, acc)
    }
  }
  return acc
}

function scoreUrl(u) {
  const s = String(u).toLowerCase()
  let n = 0
  if (/hd|upscale|enhance|result|output|srgan|remini|processed|high/.test(s)) n += 8
  if (/original|input|source|thumb|preview|tiny/.test(s)) n -= 8
  return n
}

function pickMedia(json) {
  const found = walkUrls(json)
  const urls = found.filter((x) => typeof x === 'string')
  const b64s = found.filter((x) => x && x.b64)

  urls.sort((a, b) => scoreUrl(b) - scoreUrl(a))
  if (urls[0]) return { url: urls[0] }

  const prefer = b64s.find((x) => /hd|result|image|file|output|base64/i.test(x.key)) || b64s[0]
  if (prefer) return { b64: prefer.b64 }
  return null
}

async function bajarUrl(url) {
  if (url.startsWith('data:image')) {
    return Buffer.from(url.split(',')[1], 'base64')
  }
  const img = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: TIMEOUT,
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*,*/*' },
    maxRedirects: 5
  })
  const buf = Buffer.from(img.data)
  if (!esImagenBuf(buf)) throw new Error('El enlace de Dixhub no era una imagen')
  return buf
}

async function hdDixhub(buffer) {
  const type = await fileTypeFromBuffer(buffer).catch(() => null)
  const ext = type?.ext || 'jpg'
  const mime = type?.mime || 'image/jpeg'

  const form = new FormData()
  form.append('file', buffer, { filename: `foto.${ext}`, contentType: mime })

  const res = await axios.post(HD_URL, form, {
    headers: {
      ...form.getHeaders(),
      'x-api-key': HD_KEY,
      Accept: '*/*'
    },
    responseType: 'arraybuffer',
    timeout: TIMEOUT,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    validateStatus: (s) => s < 500
  })

  const ct = String(res.headers['content-type'] || '')
  const raw = Buffer.from(res.data)

  if (!/json|text|html/i.test(ct) && esImagenBuf(raw)) return raw

  const text = raw.toString('utf8').trim()
  let json
  try { json = JSON.parse(text) } catch {
    if (esImagenBuf(raw)) return raw
    throw new Error(text.slice(0, 200) || `HTTP ${res.status}`)
  }

  if (json?.status === false || json?.success === false) {
    throw new Error(json?.message || json?.error || 'Dixhub rechazó la imagen')
  }

  const media = pickMedia(json)
  if (media?.url) return bajarUrl(media.url)
  if (media?.b64) {
    const buf = Buffer.from(String(media.b64).replace(/^data:image\/\w+;base64,/, ''), 'base64')
    if (esImagenBuf(buf)) return buf
  }

  throw new Error(json?.message || 'Dixhub no devolvió la foto HD')
}

async function paraWhatsApp(hdBuf) {
  const img = sharp(hdBuf, { failOn: 'none', unlimited: true }).rotate()
  const meta = await img.metadata()
  let w = meta.width || 1024
  let h = meta.height || 1024
  const max = 2560
  if (Math.max(w, h) > max) {
    const r = max / Math.max(w, h)
    w = Math.round(w * r)
    h = Math.round(h * r)
  }
  const jpeg = await sharp(hdBuf, { failOn: 'none', unlimited: true })
    .rotate()
    .resize(w, h, { fit: 'inside', withoutEnlargement: false, kernel: sharp.kernel.lanczos3 })
    .jpeg({ quality: 100, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer()

  const thumb = await sharp(jpeg).resize(72, 72, { fit: 'cover' }).jpeg({ quality: 40 }).toBuffer()
  return { jpeg, thumb }
}

const handler = async (m, { conn, usedPrefix, command }) => {
  const pref = usedPrefix || '.'
  const got = await bajarImagen(m)
  if (got.error) {
    await m.react?.('🎄').catch?.(() => {})
    return conn.reply(m.chat, `🎄 Envía o responde a una *imagen* con *${pref}${command}*`, m)
  }

  await m.react?.('⏳').catch?.(() => {})
  await conn.reply(m.chat, '🎄 Mejorando la foto en HD... espera ❄️', m)

  let hd
  try {
    hd = await hdDixhub(got.buffer)
  } catch (e) {
    await m.react?.('❌').catch?.(() => {})
    return conn.reply(m.chat, `❌ Falló HD:\n${e?.message || e}`, m)
  }

  if (hd.equals?.(got.buffer) || hd.length === got.buffer.length) {
    // si vino igual, igual la mandamos; no reenviar el original a propósito
  }

  const type = await fileTypeFromBuffer(hd).catch(() => null)
  const mime = type?.mime || 'image/jpeg'
  const ext = type?.ext || 'jpg'
  const { jpeg, thumb } = await paraWhatsApp(hd)

  // Documento = calidad real (WhatsApp no la re-comprime)
  await conn.sendMessage(
    m.chat,
    {
      document: hd,
      mimetype: mime,
      fileName: `foto-HD.${ext}`,
      caption: '✨ Foto en HD (abre el archivo para verla nítida)',
      jpegThumbnail: thumb
    },
    { quoted: m }
  )

  // Imagen en el chat: JPEG 100% para que no se vea como la original
  await conn.sendMessage(
    m.chat,
    {
      image: jpeg,
      jpegThumbnail: thumb,
      mimetype: 'image/jpeg',
      caption: '✨ HD'
    },
    { quoted: m }
  )

  await m.react?.('✅').catch?.(() => {})
}

handler.help = ['hd']
handler.tags = ['tools']
handler.command = ['hd', 'remini', 'upscale']

export default handler
