import sharp from 'sharp'

const MAX_SIDE = 4096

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
  try {
    if (typeof q.download === 'function') buffer = await q.download()
  } catch {}
  if (!buffer && m.quoted && typeof m.quoted.download === 'function') {
    try { buffer = await m.quoted.download() } catch {}
  }
  if (!buffer && typeof m.download === 'function') {
    try { buffer = await m.download() } catch {}
  }
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 32) return { error: 'nodata' }
  return { buffer, mime }
}

function escalaPorTamano(w, h) {
  const lado = Math.max(w, h)
  if (lado < 280) return 4
  if (lado < 520) return 3
  if (lado < 1100) return 2
  return 2
}

function limitar(w, h) {
  const longest = Math.max(w, h)
  if (longest <= MAX_SIDE) return { w, h }
  const r = MAX_SIDE / longest
  return { w: Math.max(1, Math.round(w * r)), h: Math.max(1, Math.round(h * r)) }
}

async function hdLocal(input) {
  const base = sharp(input, { failOn: 'none', unlimited: true }).rotate()
  const meta = await base.metadata()
  const w = meta.width || 512
  const h = meta.height || 512
  const scale = escalaPorTamano(w, h)
  const dest = limitar(Math.round(w * scale), Math.round(h * scale))

  const borrosa = Math.max(w, h) < 720

  let pipe = sharp(input, { failOn: 'none', unlimited: true }).rotate()

  if (borrosa) {
    pipe = pipe.median(3).normalize()
  } else {
    pipe = pipe.normalize({ lower: 2, upper: 98 })
  }

  pipe = pipe
    .resize(dest.w, dest.h, {
      kernel: sharp.kernel.lanczos3,
      fit: 'fill',
      withoutEnlargement: false
    })
    .convolve({
      width: 3,
      height: 3,
      kernel: [0, -1, 0, -1, 5, -1, 0, -1, 0],
      scale: 1,
      offset: 0
    })
    .sharpen({
      sigma: borrosa ? 1.8 : 1.25,
      m1: borrosa ? 2.2 : 1.4,
      m2: borrosa ? 0.9 : 0.6,
      x1: 2,
      y2: 10,
      y3: 20
    })
    .linear(1.12, -14)
    .modulate({ brightness: 1.04, saturation: 1.18 })
    .gamma(1.05)

  const pixels = dest.w * dest.h
  if (pixels > 2_500_000) {
    return pipe.jpeg({ quality: 95, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer()
  }
  return pipe.png({ compressionLevel: 6, quality: 100 }).toBuffer()
}

function convolucionar(src, w, h, kernel, kScale = 1) {
  const out = Buffer.alloc(src.length)
  const kw = 3
  const off = 1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0
      for (let ky = 0; ky < kw; ky++) {
        for (let kx = 0; kx < kw; kx++) {
          const ix = Math.min(w - 1, Math.max(0, x + kx - off))
          const iy = Math.min(h - 1, Math.max(0, y + ky - off))
          const i = (iy * w + ix) * 4
          const kv = kernel[ky * kw + kx]
          r += src[i] * kv
          g += src[i + 1] * kv
          b += src[i + 2] * kv
        }
      }
      const o = (y * w + x) * 4
      out[o] = Math.min(255, Math.max(0, r / kScale))
      out[o + 1] = Math.min(255, Math.max(0, g / kScale))
      out[o + 2] = Math.min(255, Math.max(0, b / kScale))
      out[o + 3] = src[o + 3]
    }
  }
  return out
}

async function hdCanvas(input) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const src = await loadImage(input)
  const scale = escalaPorTamano(src.width, src.height)
  const dest = limitar(Math.round(src.width * scale), Math.round(src.height * scale))
  const canvas = createCanvas(dest.w, dest.h)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, dest.w, dest.h)
  const id = ctx.getImageData(0, 0, dest.w, dest.h)
  const sharpPx = convolucionar(id.data, dest.w, dest.h, [0, -1, 0, -1, 5, -1, 0, -1, 0])
  for (let i = 0; i < sharpPx.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      let v = (sharpPx[i + c] - 128) * 1.12 + 128 + 6
      sharpPx[i + c] = Math.min(255, Math.max(0, v))
    }
  }
  id.data.set(sharpPx)
  ctx.putImageData(id, 0, 0)
  return canvas.toBuffer('image/jpeg', 95)
}

async function hdJimp(input) {
  const { Jimp } = await import('jimp')
  const img = await Jimp.read(input)
  const w = img.bitmap.width
  const h = img.bitmap.height
  const scale = escalaPorTamano(w, h)
  const dest = limitar(w * scale, h * scale)
  img.resize({ w: dest.w, h: dest.h })
  img.convolute([
    [0, -1, 0],
    [-1, 5, -1],
    [0, -1, 0]
  ])
  img.contrast(0.18)
  return img.getBuffer('image/jpeg')
}

const handler = async (m, { conn, usedPrefix, command }) => {
  const pref = usedPrefix || '.'
  const got = await bajarImagen(m)

  if (got.error) {
    await m.react?.('🎄').catch?.(() => {})
    return conn.reply(
      m.chat,
      `🎄 Envía o responde a una *imagen* (jpg/png/webp) con:\n*${pref}${command}*\n\nSirve para fotos borrosas, oscuras o de baja calidad.`,
      m
    )
  }

  await m.react?.('⏳').catch?.(() => {})
  await conn.reply(m.chat, '🎄 Mejorando nitidez y calidad HD de la foto... ❄️', m)

  let out = null
  let metodo = 'sharp'
  try {
    out = await hdLocal(got.buffer)
  } catch (e1) {
    try {
      metodo = 'canvas'
      out = await hdCanvas(got.buffer)
    } catch {
      try {
        metodo = 'jimp'
        out = await hdJimp(got.buffer)
      } catch (e3) {
        await m.react?.('❌').catch?.(() => {})
        return conn.reply(m.chat, `❌ No pude mejorar la imagen.\n${e1?.message || e3?.message || e3}`, m)
      }
    }
  }

  await conn.sendMessage(
    m.chat,
    {
      image: out,
      caption: '✨ Foto mejorada en HD · más nítida y con mejor calidad'
    },
    { quoted: m }
  )
  await m.react?.('✅').catch?.(() => {})
}

handler.help = ['hd']
handler.tags = ['tools']
handler.command = ['hd', 'remini', 'upscale']

export default handler
