import axios from 'axios'
import FormData from 'form-data'
import { fileTypeFromBuffer } from 'file-type'

const HD_URL = 'https://dixhub.one/v1/hd'
const HD_KEY = 'dix_4jqvfkj1g3c9'
const TIMEOUT = 120_000

function esImagenBuf(buf) {
  if (!buf || buf.length < 200) return false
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

function pickUrl(json) {
  if (!json) return null
  if (typeof json === 'string' && json.startsWith('http')) return json
  const cands = [
    json?.result_url, json?.result?.url, json?.result?.image, json?.result?.hd,
    json?.result, json?.url, json?.hd, json?.data?.url, json?.data?.image,
    json?.data?.hd, json?.image, json?.output, json?.link, json?.file
  ]
  for (const c of cands) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c)) return c
    if (typeof c === 'string' && c.startsWith('data:image')) return c
  }
  return null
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
      'x-api-key': HD_KEY
    },
    responseType: 'arraybuffer',
    timeout: TIMEOUT,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    validateStatus: (s) => s < 500
  })

  const raw = Buffer.from(res.data)
  if (esImagenBuf(raw)) return raw

  const text = raw.toString('utf8')
  let json
  try { json = JSON.parse(text) } catch {
    throw new Error(text.slice(0, 180) || `HTTP ${res.status}`)
  }

  if (json?.status === false || json?.success === false) {
    throw new Error(json?.message || json?.error || 'Dixhub rechazó la imagen')
  }

  const url = pickUrl(json)
  if (url?.startsWith('data:image')) {
    return Buffer.from(url.split(',')[1], 'base64')
  }
  if (url) {
    const img = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: TIMEOUT,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    })
    const buf = Buffer.from(img.data)
    if (!esImagenBuf(buf)) throw new Error('Dixhub no devolvió una imagen')
    return buf
  }

  const b64 = json?.result?.base64 || json?.base64 || json?.data?.base64
  if (typeof b64 === 'string' && b64.length > 100) {
    return Buffer.from(b64.replace(/^data:image\/\w+;base64,/, ''), 'base64')
  }

  throw new Error(json?.message || 'Dixhub no devolvió la foto HD')
}

const handler = async (m, { conn, usedPrefix, command }) => {
  const pref = usedPrefix || '.'
  const got = await bajarImagen(m)
  if (got.error) {
    await m.react?.('🎄').catch?.(() => {})
    return conn.reply(
      m.chat,
      `🎄 Envía o responde a una *imagen* con *${pref}${command}*`,
      m
    )
  }

  await m.react?.('⏳').catch?.(() => {})
  await conn.reply(m.chat, '🎄 Mejorando la foto en HD... espera ❄️', m)

  let out
  try {
    out = await hdDixhub(got.buffer)
  } catch (e) {
    await m.react?.('❌').catch?.(() => {})
    return conn.reply(m.chat, `❌ Falló HD:\n${e?.message || e}`, m)
  }

  const type = await fileTypeFromBuffer(out).catch(() => null)
  const mime = type?.mime || 'image/jpeg'
  const ext = type?.ext || 'jpg'

  await conn.sendMessage(
    m.chat,
    {
      document: out,
      mimetype: mime,
      fileName: `foto-HD.${ext}`,
      caption: '✨ Foto en HD'
    },
    { quoted: m }
  )

  try {
    await conn.sendMessage(m.chat, { image: out, caption: '✨ HD' }, { quoted: m })
  } catch {}

  await m.react?.('✅').catch?.(() => {})
}

handler.help = ['hd']
handler.tags = ['tools']
handler.command = ['hd', 'remini', 'upscale']

export default handler
