import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CID_PATH = path.join(__dirname, '..', 'src', 'media', 'reino-cid.jpg')
const SHADOW_PATH = path.join(__dirname, '..', 'src', 'media', 'reino-shadow.jpg')
const FONTS_DIR = path.join(__dirname, '..', 'src', 'fonts')

const W = 720
const H = 720
const FPS = 12
const TOTAL = 36

let canvasMod = null
let fontsReady = false

async function getCanvas() {
  if (canvasMod) return canvasMod
  const mod = await import('@napi-rs/canvas')
  canvasMod = mod.default?.createCanvas ? mod.default : mod
  if (!canvasMod?.createCanvas) throw new Error('Canvas no disponible')
  return canvasMod
}

function setupFonts(lib) {
  if (fontsReady) return
  const bebas = path.join(FONTS_DIR, 'BebasNeue.ttf')
  const bold = path.join(FONTS_DIR, 'MenuBold.ttf')
  try {
    if (lib.GlobalFonts?.registerFromPath) {
      if (fs.existsSync(bebas)) lib.GlobalFonts.registerFromPath(bebas, 'BebasNeue')
      if (fs.existsSync(bold)) lib.GlobalFonts.registerFromPath(bold, 'MenuBold')
      fontsReady = true
    }
  } catch {}
}

async function loadImg(lib, src) {
  if (!src) return null
  try {
    if (Buffer.isBuffer(src)) return await lib.loadImage(src)
    if (typeof src === 'string' && fs.existsSync(src)) return await lib.loadImage(src)
    if (typeof src === 'string' && /^https?:/i.test(src)) {
      const res = await fetch(src, { signal: AbortSignal.timeout(8000) })
      if (!res.ok) return null
      return await lib.loadImage(Buffer.from(await res.arrayBuffer()))
    }
  } catch {}
  return null
}

function coverCircle(ctx, img, cx, cy, r) {
  if (!img) return
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  const s = Math.max((r * 2) / img.width, (r * 2) / img.height)
  const dw = img.width * s
  const dh = img.height * s
  ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh)
  ctx.restore()
}

function coverFit(ctx, img, x, y, w, h) {
  if (!img) return
  const s = Math.max(w / img.width, h / img.height)
  const dw = img.width * s
  const dh = img.height * s
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function clamp01(t) {
  return Math.max(0, Math.min(1, t))
}

function drawBg(ctx, t, shadowMode) {
  const g = ctx.createLinearGradient(0, 0, W, H)
  if (shadowMode) {
    g.addColorStop(0, '#07040c')
    g.addColorStop(0.5, '#16081f')
    g.addColorStop(1, '#050208')
  } else {
    g.addColorStop(0, '#1a3a4a')
    g.addColorStop(0.55, '#2d6a78')
    g.addColorStop(1, '#14303c')
  }
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)

  ctx.globalAlpha = 0.18
  for (let i = 0; i < 18; i++) {
    const x = ((i * 97 + t * 40) % (W + 80)) - 40
    const y = (i * 53 + (t * 18) % 90) % H
    ctx.fillStyle = shadowMode ? '#7b2cff' : '#ffffff'
    ctx.beginPath()
    ctx.arc(x, y, 3 + (i % 3), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function drawTitle(ctx, alpha) {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.font = "52px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.shadowColor = '#7b2cff'
  ctx.shadowBlur = 18
  ctx.fillStyle = '#f4e8c1'
  const line1 = 'BIENVENIDO AL'
  const line2 = 'REINO DE LAS SOMBRAS'
  ctx.fillText(line1, W / 2, 28)
  ctx.font = "58px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.fillStyle = '#ffffff'
  ctx.fillText(line2, W / 2, 82)
  ctx.restore()
}

function drawSlash(ctx, progress) {
  if (progress <= 0) return
  const p = clamp01(progress)
  ctx.save()
  ctx.translate(W / 2, H / 2 + 40)
  ctx.rotate(-0.72)
  const len = lerp(40, 980, p)
  const glow = ctx.createLinearGradient(-len / 2, 0, len / 2, 0)
  glow.addColorStop(0, 'rgba(180,120,255,0)')
  glow.addColorStop(0.45, 'rgba(255,255,255,0.95)')
  glow.addColorStop(0.55, 'rgba(160,80,255,0.9)')
  glow.addColorStop(1, 'rgba(180,120,255,0)')
  ctx.strokeStyle = glow
  ctx.lineWidth = 28
  ctx.lineCap = 'round'
  ctx.shadowColor = '#c9a4ff'
  ctx.shadowBlur = 32
  ctx.beginPath()
  ctx.moveTo(-len / 2, 0)
  ctx.lineTo(-len / 2 + len * p, 8)
  ctx.stroke()
  ctx.lineWidth = 8
  ctx.strokeStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(-len / 2, 0)
  ctx.lineTo(-len / 2 + len * p, 8)
  ctx.stroke()
  ctx.restore()
}

function drawSurprise(ctx, avatar, appear) {
  if (appear <= 0) return
  const t = clamp01(appear)
  const bounce = 1 + Math.sin(t * Math.PI) * 0.08
  const r = 78 * bounce
  const cx = 132
  const cy = H - 150
  ctx.save()
  ctx.globalAlpha = t
  ctx.beginPath()
  ctx.arc(cx, cy, r + 8, 0, Math.PI * 2)
  ctx.fillStyle = '#f4e8c1'
  ctx.fill()
  coverCircle(ctx, avatar, cx, cy, r)
  ctx.beginPath()
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
  ctx.strokeStyle = '#7b2cff'
  ctx.lineWidth = 6
  ctx.stroke()

  ctx.font = "bold 42px 'MenuBold', sans-serif"
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#2a0044'
  ctx.lineWidth = 6
  ctx.textAlign = 'center'
  ctx.strokeText('¡?!', cx + 92, cy - r - 8)
  ctx.fillText('¡?!', cx + 92, cy - r - 8)
  ctx.restore()
}

function ffmpegEncode(framesDir, outFile) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-framerate', String(FPS),
      '-i', path.join(framesDir, 'f%03d.png'),
      '-vf', 'scale=720:720:flags=lanczos,format=yuv420p',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-an',
      outFile
    ]
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', d => { err += d.toString() })
    p.on('error', reject)
    p.on('close', code => {
      if (code === 0 && fs.existsSync(outFile)) resolve(outFile)
      else reject(new Error(err.slice(-400) || `ffmpeg ${code}`))
    })
  })
}

export async function renderReinoSombrasVideo({ avatarBuffer } = {}) {
  const lib = await getCanvas()
  setupFonts(lib)
  const cid = await loadImg(lib, CID_PATH)
  const shadow = await loadImg(lib, SHADOW_PATH)
  if (!cid || !shadow) throw new Error('No se pudieron cargar las imágenes del personaje')
  const avatar = avatarBuffer ? await loadImg(lib, avatarBuffer) : null

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reino-'))
  const canvas = lib.createCanvas(W, H)
  const ctx = canvas.getContext('2d')

  for (let i = 0; i < TOTAL; i++) {
    const t = i / (TOTAL - 1)
    ctx.clearRect(0, 0, W, H)

    const slashStart = 0.28
    const slashEnd = 0.48
    const morphStart = 0.42
    const morphEnd = 0.62
    const surpriseStart = 0.58
    const slashP = clamp01((t - slashStart) / (slashEnd - slashStart))
    const morph = clamp01((t - morphStart) / (morphEnd - morphStart))
    const surprise = clamp01((t - surpriseStart) / 0.22)
    const titleA = clamp01(t / 0.12)

    drawBg(ctx, i, morph > 0.45)

    const charY = 150
    const charH = 520
    const charW = 520
    const charX = (W - charW) / 2 + 40

    ctx.save()
    ctx.globalAlpha = 1 - morph
    if (morph < 0.99) coverFit(ctx, cid, charX, charY, charW, charH)
    ctx.restore()

    ctx.save()
    ctx.globalAlpha = morph
    if (morph > 0.02) coverFit(ctx, shadow, charX, charY, charW, charH)
    ctx.restore()

    if (t >= slashStart && t <= 0.7) drawSlash(ctx, slashP)

    if (t >= 0.4 && t <= 0.58) {
      ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - Math.abs((t - 0.49) / 0.09))})`
      ctx.fillRect(0, 0, W, H)
    }

    drawTitle(ctx, titleA)
    drawSurprise(ctx, avatar, surprise)

    fs.writeFileSync(path.join(work, `f${String(i + 1).padStart(3, '0')}.png`), canvas.toBuffer('image/png'))
  }

  const out = path.join(work, 'reino.mp4')
  await ffmpegEncode(work, out)
  const buf = fs.readFileSync(out)
  try {
    for (const f of fs.readdirSync(work)) fs.unlinkSync(path.join(work, f))
    fs.rmdirSync(work)
  } catch {}
  return buf
}
