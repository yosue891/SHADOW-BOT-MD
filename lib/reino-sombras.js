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
const FPS = 14
const TOTAL = 52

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
  try {
    const bebas = path.join(FONTS_DIR, 'BebasNeue.ttf')
    const bold = path.join(FONTS_DIR, 'MenuBold.ttf')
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
  } catch {}
  return null
}

function clamp01(t) {
  return Math.max(0, Math.min(1, t))
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function easeOut(t) {
  return 1 - Math.pow(1 - t, 3)
}

function coverCircle(ctx, img, cx, cy, r) {
  if (!img) return
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  const s = Math.max((r * 2) / img.width, (r * 2) / img.height)
  ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s)
  ctx.restore()
}

function drawSnow(ctx, frame, night) {
  ctx.save()
  ctx.fillStyle = night ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.95)'
  for (let i = 0; i < 55; i++) {
    const x = (i * 137 + frame * (1.2 + (i % 5) * 0.4)) % W
    const y = (i * 83 + frame * (3 + i % 4)) % H
    ctx.beginPath()
    ctx.arc(x, y, 1.4 + (i % 4), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawTree(ctx, tx, ty, scale) {
  ctx.save()
  ctx.translate(tx, ty)
  ctx.scale(scale, scale)
  ctx.fillStyle = '#5a3218'
  ctx.fillRect(-14, 160, 28, 70)
  const layers = [
    [0, 20, 110],
    [18, 70, 95],
    [40, 115, 80]
  ]
  for (const [y, , w] of [
    [-10, 0, 130],
    [40, 0, 112],
    [88, 0, 92],
    [130, 0, 72]
  ]) {
    ctx.beginPath()
    ctx.moveTo(0, y - 50)
    ctx.lineTo(w, y + 40)
    ctx.lineTo(-w, y + 40)
    ctx.closePath()
    ctx.fillStyle = '#0f5a32'
    ctx.fill()
    ctx.fillStyle = '#147a42'
    ctx.beginPath()
    ctx.moveTo(-8, y - 40)
    ctx.lineTo(w * 0.55, y + 32)
    ctx.lineTo(-w * 0.2, y + 32)
    ctx.closePath()
    ctx.fill()
  }
  const ornaments = [
    [-40, 30, '#c41e3a'], [35, 45, '#f4d03f'], [-20, 80, '#e74c3c'],
    [48, 95, '#f7dc6f'], [-52, 120, '#c0392b'], [18, 135, '#f1c40f'],
    [0, 70, '#e8e8e8']
  ]
  for (const [x, y, c] of ornaments) {
    ctx.beginPath()
    ctx.arc(x, y, 8, 0, Math.PI * 2)
    ctx.fillStyle = c
    ctx.fill()
  }
  ctx.fillStyle = '#f4d03f'
  ctx.beginPath()
  ctx.moveTo(0, -78)
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (Math.PI * 2 / 5)
    ctx.lineTo(Math.cos(a) * 16, -62 + Math.sin(a) * 16)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawGifts(ctx, x, y) {
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = '#8b1e2d'
  ctx.fillRect(0, 0, 54, 38)
  ctx.fillStyle = '#f4d03f'
  ctx.fillRect(22, 0, 10, 38)
  ctx.fillRect(0, 14, 54, 8)
  ctx.fillStyle = '#1e4d2b'
  ctx.fillRect(58, 8, 40, 30)
  ctx.fillStyle = '#c41e3a'
  ctx.fillRect(74, 8, 8, 30)
  ctx.restore()
}

function drawChristmasBg(ctx, frame, night) {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  if (night > 0.5) {
    g.addColorStop(0, '#0b1020')
    g.addColorStop(0.45, '#1a1230')
    g.addColorStop(1, '#2a1810')
  } else {
    g.addColorStop(0, '#1a3a5c')
    g.addColorStop(0.4, '#2d5a7a')
    g.addColorStop(1, '#dfeaf2')
  }
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)

  ctx.fillStyle = night > 0.5 ? '#3d2a22' : '#e8f4fa'
  ctx.beginPath()
  ctx.moveTo(0, 560)
  ctx.quadraticCurveTo(180, 520, 360, 555)
  ctx.quadraticCurveTo(540, 590, 720, 540)
  ctx.lineTo(720, 720)
  ctx.lineTo(0, 720)
  ctx.fill()

  drawTree(ctx, 92, 250, 0.95)
  drawTree(ctx, 640, 280, 0.72)
  drawGifts(ctx, 40, 575)
  drawGifts(ctx, 600, 585)

  ctx.fillStyle = night > 0.5 ? '#c9a227' : '#fff6d5'
  ctx.beginPath()
  ctx.arc(560, 90, 28, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = night > 0.5 ? '#0b1020' : '#1a3a5c'
  ctx.beginPath()
  ctx.arc(548, 82, 22, 0, Math.PI * 2)
  ctx.fill()

  drawSnow(ctx, frame, night > 0.5)
}

function drawTitle(ctx, a) {
  ctx.save()
  ctx.globalAlpha = a
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.shadowColor = '#7b1e2d'
  ctx.shadowBlur = 14
  ctx.font = "48px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.fillStyle = '#f6e7b4'
  ctx.fillText('BIENVENIDO AL', W / 2, 16)
  ctx.font = "54px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.fillStyle = '#ffffff'
  ctx.fillText('REINO DE LAS SOMBRAS', W / 2, 66)
  ctx.restore()
}

function drawBoot(ctx, x, y, dir, form) {
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = form > 0.5 ? '#1a1424' : '#1e2a6b'
  ctx.beginPath()
  ctx.ellipse(dir * 10, 4, 22, 10, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = form > 0.5 ? '#6b3aa8' : '#d4b24a'
  ctx.fillRect(-10, -6, 20, 5)
  ctx.restore()
}

function drawLeg(ctx, hipX, hipY, hipA, kneeA, form, dir) {
  const thigh = 52
  const shin = 48
  const kx = hipX + Math.sin(hipA) * thigh
  const ky = hipY + Math.cos(hipA) * thigh
  const fx = kx + Math.sin(hipA + kneeA) * shin
  const fy = ky + Math.cos(hipA + kneeA) * shin
  ctx.lineCap = 'round'
  ctx.strokeStyle = form > 0.5 ? '#16121f' : '#1e2a6b'
  ctx.lineWidth = 22
  ctx.beginPath()
  ctx.moveTo(hipX, hipY)
  ctx.lineTo(kx, ky)
  ctx.stroke()
  ctx.strokeStyle = form > 0.5 ? '#2a2438' : '#24306e'
  ctx.beginPath()
  ctx.moveTo(kx, ky)
  ctx.lineTo(fx, fy)
  ctx.stroke()
  ctx.strokeStyle = form > 0.5 ? '#6b3aa8' : '#d4b24a'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(kx, ky, 7, 0, Math.PI * 2)
  ctx.stroke()
  drawBoot(ctx, fx, fy, dir, form)
  return { fx, fy }
}

function drawSpritePuppet(ctx, img, opts) {
  const { cx, cy, r, squash, tilt, alpha, form, leftA, rightA, leftK, rightK } = opts
  if (!img || alpha <= 0) return
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(cx, cy)
  ctx.rotate(tilt)
  ctx.scale(1 + (1 - squash) * 0.06, squash)

  const waist = r * 0.42
  const hipY = waist - 6
  drawLeg(ctx, -22, hipY, leftA, leftK, form, -1)
  drawLeg(ctx, 22, hipY, rightA, rightK, form, 1)

  ctx.save()
  ctx.beginPath()
  ctx.rect(-r, -r, r * 2, r + waist)
  ctx.clip()
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.clip()
  const s = Math.max((r * 2) / img.width, (r * 2) / img.height)
  ctx.drawImage(img, -(img.width * s) / 2, -(img.height * s) / 2, img.width * s, img.height * s)
  ctx.restore()

  ctx.restore()
}

function drawGroundShadow(ctx, cx, footY) {
  ctx.save()
  ctx.globalAlpha = 0.28
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.ellipse(cx, footY, 90, 14, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawSlash(ctx, p) {
  if (p <= 0 || p >= 1) return
  ctx.save()
  ctx.translate(W * 0.55, H * 0.5)
  ctx.rotate(-0.7)
  const len = 780 * easeOut(p)
  ctx.shadowColor = '#e8d48a'
  ctx.shadowBlur = 24
  const g = ctx.createLinearGradient(-len / 2, 0, len / 2, 0)
  g.addColorStop(0, 'rgba(255,230,150,0)')
  g.addColorStop(0.5, 'rgba(255,255,255,0.95)')
  g.addColorStop(1, 'rgba(180,40,40,0)')
  ctx.strokeStyle = g
  ctx.lineWidth = 18
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-len / 2, 0)
  ctx.lineTo(len / 2, 10)
  ctx.stroke()
  ctx.restore()
}

function drawUser(ctx, img, appear, frame) {
  if (appear <= 0) return
  const t = clamp01(appear)
  const cx = 128
  const cy = 560
  const r = 68 * (0.85 + 0.15 * t)
  ctx.save()
  ctx.globalAlpha = t
  ctx.beginPath()
  ctx.arc(cx, cy, r + 8, 0, Math.PI * 2)
  ctx.fillStyle = '#f4d03f'
  ctx.fill()
  if (img) coverCircle(ctx, img, cx, cy, r)
  ctx.beginPath()
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
  ctx.strokeStyle = '#c41e3a'
  ctx.lineWidth = 5
  ctx.stroke()
  ctx.font = "bold 38px 'MenuBold', sans-serif"
  ctx.textAlign = 'center'
  ctx.lineWidth = 6
  ctx.strokeStyle = '#3a0010'
  ctx.fillStyle = '#fff'
  const wob = Math.sin(frame * 0.6) * 2
  ctx.strokeText('¡?!', cx + 90, cy - r + wob)
  ctx.fillText('¡?!', cx + 90, cy - r + wob)
  ctx.restore()
}

function ffmpegEncode(framesDir, outFile) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', [
      '-y', '-framerate', String(FPS),
      '-i', path.join(framesDir, 'f%03d.png'),
      '-vf', 'scale=720:720:flags=lanczos,format=yuv420p',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-an', outFile
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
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
  if (!cid || !shadow) throw new Error('Faltan las imágenes del personaje')
  const avatar = avatarBuffer ? await loadImg(lib, avatarBuffer) : null

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reino-'))
  const canvas = lib.createCanvas(W, H)
  const ctx = canvas.getContext('2d')

  const cx = W * 0.54
  const cy = 355
  const r = 188

  for (let i = 0; i < TOTAL; i++) {
    const t = i / (TOTAL - 1)
    ctx.clearRect(0, 0, W, H)

    const morph = clamp01((t - 0.5) / 0.16)
    const night = morph
    const slashP = t >= 0.34 && t <= 0.52 ? clamp01((t - 0.34) / 0.16) : 0
    const surprise = clamp01((t - 0.62) / 0.14)
    const titleA = clamp01(t / 0.08)

    const walk = i * 0.55
    let leftA = 0.18 + Math.sin(walk) * 0.55
    let rightA = 0.18 + Math.sin(walk + Math.PI) * 0.55
    let leftK = 0.15 + Math.max(0, Math.sin(walk)) * 0.35
    let rightK = 0.15 + Math.max(0, Math.sin(walk + Math.PI)) * 0.35
    let squash = 1 + Math.sin(walk) * 0.03
    let tilt = Math.sin(walk) * 0.06
    let bodyX = cx + Math.sin(walk) * 10

    if (t >= 0.28 && t < 0.38) {
      const w = (t - 0.28) / 0.1
      tilt = lerp(tilt, 0.38, w)
      leftA = lerp(leftA, 0.55, w)
      rightA = lerp(rightA, -0.15, w)
      squash = lerp(1, 0.94, w)
    } else if (t >= 0.38 && t < 0.52) {
      const w = (t - 0.38) / 0.14
      tilt = lerp(0.38, -0.5, easeOut(w))
      leftA = lerp(0.55, -0.1, w)
      rightA = lerp(-0.15, 0.7, w)
      squash = lerp(0.94, 1.06, w)
    } else if (t >= 0.52) {
      tilt = lerp(-0.15, 0.04, morph)
      leftA = 0.22 + Math.sin(i * 0.3) * 0.08
      rightA = 0.22 - Math.sin(i * 0.3) * 0.08
      leftK = 0.2
      rightK = 0.2
      bodyX = cx
      squash = 1
    }

    const puppet = {
      cx: bodyX,
      cy,
      r,
      squash,
      tilt,
      form: morph,
      leftA,
      rightA,
      leftK,
      rightK
    }

    drawChristmasBg(ctx, i, night)
    drawGroundShadow(ctx, bodyX, 618)
    drawSpritePuppet(ctx, cid, { ...puppet, alpha: 1 - morph })
    drawSpritePuppet(ctx, shadow, { ...puppet, alpha: morph })
    if (slashP) drawSlash(ctx, slashP)
    if (t > 0.42 && t < 0.56) {
      const flash = 1 - Math.abs((t - 0.49) / 0.07)
      ctx.fillStyle = `rgba(255,250,230,${0.45 * clamp01(flash)})`
      ctx.fillRect(0, 0, W, H)
    }
    drawTitle(ctx, titleA)
    drawUser(ctx, avatar, surprise, i)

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
