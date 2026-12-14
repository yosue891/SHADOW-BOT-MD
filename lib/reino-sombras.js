import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCENE_PATH = path.join(__dirname, '..', 'src', 'media', 'reino-scene.jpg')
const FONTS_DIR = path.join(__dirname, '..', 'src', 'fonts')

const W = 720
const H = 720
const FPS = 14
const TOTAL = 56

const TITLE_L1 = 'BIENVENIDO AL'
const TITLE_L2 = 'REINO DE LAS SOMBRAS'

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

function easeIn(t) {
  return t * t
}

function coverDraw(ctx, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height)
  const dw = img.width * s
  const dh = img.height * s
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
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

function drawNight(ctx) {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, '#12080c')
  g.addColorStop(0.5, '#2a1014')
  g.addColorStop(1, '#1a0c08')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

function burst(ctx, x, y, r, a) {
  ctx.save()
  ctx.globalAlpha = a
  const g = ctx.createRadialGradient(x, y, 4, x, y, r)
  g.addColorStop(0, '#fff6d0')
  g.addColorStop(0.25, '#ffb347')
  g.addColorStop(0.55, '#ff4d1a')
  g.addColorStop(1, 'rgba(80,10,0,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawSparks(ctx, frame, power) {
  ctx.save()
  for (let i = 0; i < 40; i++) {
    const ang = i * 0.7 + frame * 0.08
    const dist = (20 + (i * 37) % 280) * power
    const x = W / 2 + Math.cos(ang) * dist
    const y = H / 2 + Math.sin(ang) * dist * 0.72
    ctx.globalAlpha = 0.35 + (i % 3) * 0.2
    ctx.fillStyle = i % 2 ? '#ffe08a' : '#ff6a2a'
    ctx.beginPath()
    ctx.arc(x, y, 3 + (i % 4), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawTitleFromExplosion(ctx, progress, frame) {
  const p = clamp01(progress)
  if (p <= 0) return
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#ff6a2a'
  ctx.shadowBlur = 18

  const drawLine = (text, y, size) => {
    const chars = [...text]
    const step = Math.min(38, (W - 80) / Math.max(chars.length, 1))
    const start = W / 2 - ((chars.length - 1) * step) / 2
    chars.forEach((ch, i) => {
      if (ch === ' ') return
      const born = clamp01((p - i / (chars.length + 6)) / 0.22)
      if (born <= 0) return
      const pop = easeOut(born)
      const jx = Math.sin(frame * 0.5 + i) * (1 - pop) * 18
      const jy = lerp(-80, 0, pop) + Math.cos(frame * 0.4 + i) * (1 - pop) * 12
      ctx.save()
      ctx.globalAlpha = pop
      ctx.translate(start + i * step + jx, y + jy)
      ctx.rotate((1 - pop) * 0.4 * (i % 2 ? 1 : -1))
      ctx.scale(0.6 + pop * 0.5, 0.6 + pop * 0.5)
      ctx.font = `${size}px 'BebasNeue', 'Arial Narrow', sans-serif`
      ctx.fillStyle = '#fff4c8'
      ctx.strokeStyle = '#7a1208'
      ctx.lineWidth = 6
      ctx.strokeText(ch, 0, 0)
      ctx.fillText(ch, 0, 0)
      ctx.restore()
    })
  }

  drawLine(TITLE_L1, 58, 46)
  drawLine(TITLE_L2, 112, 50)
  ctx.restore()
}

function drawAvatarDrop(ctx, img, t, frame) {
  const enter = clamp01(t / 0.18)
  const drop = clamp01((t - 0.22) / 0.2)
  if (enter <= 0) return
  const cy = lerp(H / 2, H + 160, easeIn(drop))
  const r = lerp(0, 150, easeOut(enter)) * lerp(1, 0.55, drop)
  const a = lerp(1, 0, Math.max(0, (drop - 0.65) / 0.35))
  if (a <= 0.02) return
  ctx.save()
  ctx.globalAlpha = a
  ctx.translate(W / 2, cy)
  ctx.rotate(drop * 0.35)
  ctx.beginPath()
  ctx.arc(0, 0, r + 10, 0, Math.PI * 2)
  ctx.fillStyle = '#f4d03f'
  ctx.fill()
  if (img) coverCircle(ctx, img, 0, 0, r)
  else {
    ctx.fillStyle = '#f3d7c4'
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(0, 0, r + 5, 0, Math.PI * 2)
  ctx.strokeStyle = '#c41e3a'
  ctx.lineWidth = 7
  ctx.stroke()
  ctx.restore()
}

function drawSceneLive(ctx, img, appear, frame) {
  if (appear <= 0 || !img) return
  const p = easeOut(clamp01(appear))
  const shake = appear > 0.4 ? Math.sin(frame * 1.4) * 4 : 0
  const pulse = 1 + Math.sin(frame * 0.35) * 0.018
  const zoom = lerp(1.18, 1.04, p) * pulse
  ctx.save()
  ctx.globalAlpha = p
  ctx.translate(W / 2 + shake, H / 2 + 36 + Math.sin(frame * 0.25) * 3)
  ctx.rotate(Math.sin(frame * 0.12) * 0.012)
  ctx.scale(zoom, zoom)
  coverDraw(ctx, img, -W / 2, -H / 2 + 20, W, H * 0.78)
  ctx.restore()
}

function ffmpegEncode(framesDir, outFile) {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', [
      '-y', '-framerate', String(FPS),
      '-i', path.join(framesDir, 'f%03d.png'),
      '-vf', 'scale=720:720:flags=lanczos,format=yuv420p',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-an', outFile
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    proc.stderr.on('data', d => { err += d.toString() })
    proc.on('error', reject)
    proc.on('close', code => {
      if (code === 0 && fs.existsSync(outFile)) resolve(outFile)
      else reject(new Error(err.slice(-400) || `ffmpeg ${code}`))
    })
  })
}

export async function renderReinoSombrasVideo({ avatarBuffer } = {}) {
  const lib = await getCanvas()
  setupFonts(lib)
  const scene = await loadImg(lib, SCENE_PATH)
  if (!scene) throw new Error('Falta la imagen del Reino de las Sombras')
  const avatar = avatarBuffer ? await loadImg(lib, avatarBuffer) : null

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reino-'))
  const canvas = lib.createCanvas(W, H)
  const ctx = canvas.getContext('2d')

  for (let i = 0; i < TOTAL; i++) {
    const t = i / (TOTAL - 1)
    ctx.clearRect(0, 0, W, H)
    drawNight(ctx)

    const boom = clamp01((t - 0.16) / 0.22)
    const sceneA = clamp01((t - 0.28) / 0.22)
    const letters = clamp01((t - 0.32) / 0.38)

    if (boom > 0) {
      burst(ctx, W / 2, H / 2, 80 + boom * 420, 0.55 * (1 - boom * 0.35))
      burst(ctx, 180, 260, 40 + boom * 180, 0.4)
      burst(ctx, 540, 300, 50 + boom * 200, 0.4)
      drawSparks(ctx, i, boom)
    }

    drawSceneLive(ctx, scene, sceneA, i)

    if (boom > 0.15) {
      burst(ctx, 120, 480, 30 + Math.sin(i * 0.5) * 12, 0.28)
      burst(ctx, 600, 500, 36 + Math.cos(i * 0.4) * 14, 0.3)
    }

    drawAvatarDrop(ctx, avatar, t, i)
    drawTitleFromExplosion(ctx, letters, i)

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
