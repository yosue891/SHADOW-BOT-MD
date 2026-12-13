import sharp from 'sharp'

const MAX_SIDE = 4096
const SCALE = 2

async function bajarImagen(m) {
  const q = m.quoted ? m.quoted : m
  const mime = q.mimetype || q.msg?.mimetype || q.mediaType || ''
  const esImg =
    /image/.test(mime) ||
    q.mtype === 'imageMessage' ||
    m.mtype === 'imageMessage' ||
    !!q.image ||
    !!(q.msg && q.msg.mimetype && /image/.test(q.msg.mimetype))

  if (!esImg && !q.download) {
    return { error: 'noimg' }
  }

  let buffer = null
  try {
    if (typeof q.download === 'function') buffer = await q.download()
  } catch {}
  if (!buffer && m.quoted && typeof m.quoted.download === 'function') {
    try { buffer = await m.quoted.download() } catch {}
  }
  if (!buffer && typeof m.download === 'function') {
    try { buffer = await m.download() } catch {}
  }

  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 32) {
    return { error: 'nodata' }
  }
  return { buffer, mime }
}

async function hdLocal(input) {
  const img = sharp(input, { failOn: 'none' }).rotate()
  const meta = await img.metadata()
  let w = meta.width || 512
  let h = meta.height || 512
  let nw = Math.round(w * SCALE)
  let nh = Math.round(h * SCALE)
  const longest = Math.max(nw, nh)
  if (longest > MAX_SIDE) {
    const r = MAX_SIDE / longest
    nw = Math.max(1, Math.round(nw * r))
    nh = Math.max(1, Math.round(nh * r))
  }

  return img
    .resize(nw, nh, {
      kernel: sharp.kernel.lanczos3,
      fit: 'fill',
      withoutEnlargement: false
    })
    .sharpen({ sigma: 1.15, m1: 1.0, m2: 0.55 })
    .modulate({ brightness: 1.03, saturation: 1.08 })
    .jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer()
}

async function hdCanvas(input) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const src = await loadImage(input)
  let nw = Math.round(src.width * SCALE)
  let nh = Math.round(src.height * SCALE)
  const longest = Math.max(nw, nh)
  if (longest > MAX_SIDE) {
    const r = MAX_SIDE / longest
    nw = Math.max(1, Math.round(nw * r))
    nh = Math.max(1, Math.round(nh * r))
  }
  const canvas = createCanvas(nw, nh)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, nw, nh)
  const id = ctx.getImageData(0, 0, nw, nh)
  const d = id.data
  const copy = Buffer.from(d)
  const amount = 0.45
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.min(255, Math.max(0, d[i] + amount * (d[i] - copy[i])))
    d[i + 1] = Math.min(255, Math.max(0, d[i + 1] + amount * (d[i + 1] - copy[i + 1])))
    d[i + 2] = Math.min(255, Math.max(0, d[i + 2] + amount * (d[i + 2] - copy[i + 2])))
  }
  ctx.putImageData(id, 0, 0)
  return canvas.toBuffer('image/jpeg', 92)
}

async function hdJimp(input) {
  const { Jimp } = await import('jimp')
  const img = await Jimp.read(input)
  const w = img.bitmap.width
  const h = img.bitmap.height
  let nw = w * SCALE
  let nh = h * SCALE
  const longest = Math.max(nw, nh)
  if (longest > MAX_SIDE) {
    const r = MAX_SIDE / longest
    nw = Math.max(1, Math.round(nw * r))
    nh = Math.max(1, Math.round(nh * r))
  }
  img.resize({ w: nw, h: nh })
  img.convolute([
    [0, -0.5, 0],
    [-0.5, 3, -0.5],
    [0, -0.5, 0]
  ])
  return img.getBuffer('image/jpeg')
}

const handler = async (m, { conn, usedPrefix, command }) => {
  const pref = usedPrefix || '.'
  const got = await bajarImagen(m)

  if (got.error) {
    await m.react?.('🎄').catch?.(() => {})
    return conn.reply(
      m.chat,
      `🎄 Envía o responde a una *imagen* (jpg/png/webp) con:\n*${pref}${command}*`,
      m
    )
  }

  await m.react?.('⏳').catch?.(() => {})
  await conn.reply(m.chat, '🎄 Mejorando la imagen en HD (local, sin API)... ❄️', m)

  let out = null
  let metodo = 'sharp'
  try {
    out = await hdLocal(got.buffer)
  } catch (e1) {
    try {
      metodo = 'canvas'
      out = await hdCanvas(got.buffer)
    } catch (e2) {
      try {
        metodo = 'jimp'
        out = await hdJimp(got.buffer)
      } catch (e3) {
        await m.react?.('❌').catch?.(() => {})
        return conn.reply(
          m.chat,
          `❌ No pude poner la imagen en HD.\n${e1?.message || e3?.message || e3}`,
          m
        )
      }
    }
  }

  await conn.sendMessage(
    m.chat,
    {
      image: out,
      caption: `✨ Imagen en HD (×${SCALE}) · ${metodo}`
    },
    { quoted: m }
  )
  await m.react?.('✅').catch?.(() => {})
}

handler.help = ['hd']
handler.tags = ['tools']
handler.command = ['hd', 'remini', 'upscale']

export default handler
