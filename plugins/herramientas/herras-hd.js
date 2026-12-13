import axios from 'axios'
import FormData from 'form-data'
import sharp from 'sharp'
import { fileTypeFromBuffer } from 'file-type'

const TIMEOUT = 90_000

function esImagenBuf(buf) {
  if (!buf || buf.length < 800) return false
  if (buf[0] === 0xff && buf[1] === 0xd8) return true
  if (buf[0] === 0x89 && buf[1] === 0x50) return true
  if (buf[0] === 0x52 && buf[1] === 0x49) return true
  if (buf[8] === 0x57 && buf[9] === 0x45) return true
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

async function toJpeg(buf) {
  try {
    return await sharp(buf, { failOn: 'none' }).rotate().jpeg({ quality: 95, mozjpeg: true }).toBuffer()
  } catch {
    return buf
  }
}

async function uploadCatbox(buffer) {
  const type = await fileTypeFromBuffer(buffer).catch(() => null)
  const ext = type?.ext || 'jpg'
  const form = new FormData()
  form.append('reqtype', 'fileupload')
  form.append('fileToUpload', buffer, `hd.${ext}`)
  const { data } = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: form.getHeaders(),
    timeout: 45000
  })
  const url = String(data || '').trim()
  if (!url.startsWith('http')) throw new Error('catbox')
  return url
}

async function downloadImg(url) {
  const { data, headers } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: TIMEOUT,
    headers: { 'User-Agent': 'Mozilla/5.0' },
    maxRedirects: 5
  })
  const buf = Buffer.from(data)
  const ct = String(headers['content-type'] || '')
  if (esImagenBuf(buf) || /image\//i.test(ct)) return buf
  throw new Error('no img')
}

function pickUrl(json) {
  if (!json) return null
  if (typeof json === 'string' && json.startsWith('http')) return json
  const cands = [
    json?.result_url, json?.result?.url, json?.result?.image, json?.result,
    json?.url, json?.data?.url, json?.data?.image, json?.image, json?.output,
    json?.hasil, json?.link
  ]
  for (const c of cands) {
    if (typeof c === 'string' && c.startsWith('http')) return c
    if (typeof c === 'string' && c.startsWith('data:image')) return c
  }
  return null
}

async function fromJsonOrBuf(data, headers) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  if (esImagenBuf(buf)) return buf
  const text = buf.toString('utf8')
  if (text.startsWith('{') || text.startsWith('[')) {
    const json = JSON.parse(text)
    const url = pickUrl(json)
    if (url?.startsWith('data:image')) {
      const b64 = url.split(',')[1]
      return Buffer.from(b64, 'base64')
    }
    if (url) return downloadImg(url)
  }
  throw new Error('bad')
}

async function apiVyro(buffer) {
  const jpg = await toJpeg(buffer)
  const form = new FormData()
  form.append('model_version', 1)
  form.append('image', jpg, { filename: 'enhance.jpg', contentType: 'image/jpeg' })
  const res = await axios.post('https://inferenceengine.vyro.ai/enhance', form, {
    headers: { ...form.getHeaders(), 'User-Agent': 'okhttp/4.9.3' },
    responseType: 'arraybuffer',
    timeout: TIMEOUT
  })
  return fromJsonOrBuf(res.data, res.headers)
}

async function apiVyroRestore(buffer) {
  const jpg = await toJpeg(buffer)
  const form = new FormData()
  form.append('model_version', 1)
  form.append('image', jpg, { filename: 'restore.jpg', contentType: 'image/jpeg' })
  const res = await axios.post('https://inferenceengine.vyro.ai/restore', form, {
    headers: { ...form.getHeaders(), 'User-Agent': 'okhttp/4.9.3' },
    responseType: 'arraybuffer',
    timeout: TIMEOUT
  })
  return fromJsonOrBuf(res.data, res.headers)
}

async function apiPixelcut(buffer) {
  const jpg = await toJpeg(buffer)
  const form = new FormData()
  form.append('image', jpg, { filename: 'image.jpg', contentType: 'image/jpeg' })
  form.append('scale', '4')
  const res = await axios.post('https://api2.pixelcut.app/image/upscale/v1', form, {
    headers: { ...form.getHeaders(), accept: 'application/json', 'x-client-version': 'web', 'x-locale': 'es' },
    timeout: TIMEOUT
  })
  const url = pickUrl(res.data)
  if (!url) throw new Error('pixelcut')
  return downloadImg(url)
}

async function apiUrlEnhance(url) {
  const endpoints = [
    `https://widipe.com/remini?url=${encodeURIComponent(url)}`,
    `https://api.siputzx.my.id/api/iloveimg/upscale?image=${encodeURIComponent(url)}`,
    `https://api.siputzx.my.id/api/tools/upscale?url=${encodeURIComponent(url)}`,
    `https://btch.us.kg/remini?url=${encodeURIComponent(url)}`,
    `https://api.nyxs.pw/tools/hd?url=${encodeURIComponent(url)}`
  ]
  let last
  for (const ep of endpoints) {
    try {
      const res = await axios.get(ep, {
        responseType: 'arraybuffer',
        timeout: TIMEOUT,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        validateStatus: (s) => s < 500
      })
      const out = await fromJsonOrBuf(res.data, res.headers)
      if (esImagenBuf(out) && out.length > 2000) return out
    } catch (e) {
      last = e
    }
  }
  throw last || new Error('url apis')
}

async function hdLocalFuerte(input) {
  const img = sharp(input, { failOn: 'none', unlimited: true }).rotate()
  const meta = await img.metadata()
  const w = meta.width || 400
  const h = meta.height || 400
  const scale = Math.max(w, h) < 600 ? 4 : 3
  let nw = Math.round(w * scale)
  let nh = Math.round(h * scale)
  const max = 4096
  if (Math.max(nw, nh) > max) {
    const r = max / Math.max(nw, nh)
    nw = Math.round(nw * r)
    nh = Math.round(nh * r)
  }

  return sharp(input, { failOn: 'none', unlimited: true })
    .rotate()
    .median(3)
    .normalize()
    .resize(nw, nh, { kernel: sharp.kernel.lanczos3, fit: 'fill' })
    .convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 12, -1, -1, -1, -1], scale: 4, offset: 0 })
    .sharpen({ sigma: 2.2, m1: 2.4, m2: 1.0, x1: 2, y2: 10, y3: 20 })
    .linear(1.15, -18)
    .modulate({ brightness: 1.05, saturation: 1.22 })
    .jpeg({ quality: 98, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer()
}

async function mejorar(buffer) {
  const intentos = [
    ['IA Vyro', apiVyro],
    ['IA Restore', apiVyroRestore],
    ['Pixelcut 4x', apiPixelcut],
    ['APIs HD', async (b) => apiUrlEnhance(await uploadCatbox(b))]
  ]
  for (const [nombre, fn] of intentos) {
    try {
      const out = await fn(buffer)
      if (esImagenBuf(out) && out.length >= buffer.length * 0.5) {
        return { out, nombre }
      }
    } catch {}
  }
  const out = await hdLocalFuerte(buffer)
  return { out, nombre: 'local HD' }
}

const handler = async (m, { conn, usedPrefix, command }) => {
  const pref = usedPrefix || '.'
  const got = await bajarImagen(m)
  if (got.error) {
    await m.react?.('🎄').catch?.(() => {})
    return conn.reply(
      m.chat,
      `🎄 Envía o responde a una *imagen* con *${pref}${command}*\nLa mejoraré con IA y te la mando en HD (sin comprimir).`,
      m
    )
  }

  await m.react?.('⏳').catch?.(() => {})
  await conn.reply(m.chat, '🎄 Mejorando la foto con IA (desenfocar / HD)... espera ❄️', m)

  let result
  try {
    result = await mejorar(got.buffer)
  } catch (e) {
    await m.react?.('❌').catch?.(() => {})
    return conn.reply(m.chat, `❌ No pude mejorar la imagen.\n${e?.message || e}`, m)
  }

  const jpeg = await toJpeg(result.out)

  // WhatsApp aplasta las fotos si van como "image". Se manda documento = calidad real.
  await conn.sendMessage(
    m.chat,
    {
      document: jpeg,
      mimetype: 'image/jpeg',
      fileName: 'foto-HD.jpg',
      caption: `✨ Foto mejorada en HD (${result.nombre})\nAbre el archivo: así WhatsApp no la vuelve a comprimir.`
    },
    { quoted: m }
  )

  try {
    await conn.sendMessage(m.chat, { image: jpeg, caption: '👀 Vista previa (WhatsApp la comprime un poco)' }, { quoted: m })
  } catch {}

  await m.react?.('✅').catch?.(() => {})
}

handler.help = ['hd']
handler.tags = ['tools']
handler.command = ['hd', 'remini', 'upscale']

export default handler
