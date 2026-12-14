import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FONTS_DIR = path.join(__dirname, '..', 'src', 'fonts')

const W = 720
const H = 720
const FPS = 14
const TOTAL = 48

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
  } catch {}
  return null
}

function clamp01(t) {
  return Math.max(0, Math.min(1, t))
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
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

function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
}

function drawBg(ctx, frame, shadow) {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  if (shadow > 0.5) {
    g.addColorStop(0, '#120814')
    g.addColorStop(0.55, '#1a0a22')
    g.addColorStop(1, '#07040c')
  } else {
    g.addColorStop(0, '#9ed7e6')
    g.addColorStop(0.45, '#7ec8d8')
    g.addColorStop(1, '#4aa0b4')
  }
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)

  ctx.save()
  ctx.globalAlpha = shadow > 0.5 ? 0.12 : 0.28
  ctx.fillStyle = shadow > 0.5 ? '#ff2a2a' : '#ffffff'
  for (let i = 0; i < 16; i++) {
    const x = 40 + (i * 97 + frame * 3) % (W - 80)
    const y = 80 + (i * 61) % (H - 120)
    ctx.beginPath()
    ctx.arc(x, y, 10, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  if (shadow > 0.35) {
    ctx.save()
    ctx.globalAlpha = 0.18 * shadow
    ctx.fillStyle = '#7b2cff'
    for (let i = 0; i < 10; i++) {
      const x = (i * 83 + frame * 6) % W
      const y = H - ((frame * 8 + i * 50) % H)
      ctx.beginPath()
      ctx.arc(x, y, 3, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}

function drawTitle(ctx, a) {
  ctx.save()
  ctx.globalAlpha = a
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.shadowColor = '#6b21a8'
  ctx.shadowBlur = 16
  ctx.font = "50px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.fillStyle = '#f6e7b4'
  ctx.fillText('BIENVENIDO AL', W / 2, 22)
  ctx.font = "56px 'BebasNeue', 'Arial Narrow', sans-serif"
  ctx.fillStyle = '#ffffff'
  ctx.fillText('REINO DE LAS SOMBRAS', W / 2, 74)
  ctx.restore()
}

function drawHair(ctx, hx, hy, s, hood) {
  ctx.fillStyle = '#1a1a22'
  ellipse(ctx, hx, hy - 8 * s, 92 * s, 86 * s)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(hx - 95 * s, hy + 10 * s)
  ctx.quadraticCurveTo(hx - 110 * s, hy + 70 * s, hx - 55 * s, hy + 55 * s)
  ctx.quadraticCurveTo(hx - 80 * s, hy + 20 * s, hx - 40 * s, hy - 10 * s)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(hx + 90 * s, hy + 8 * s)
  ctx.quadraticCurveTo(hx + 108 * s, hy + 68 * s, hx + 52 * s, hy + 52 * s)
  ctx.fill()
  ctx.fillStyle = '#2a2a36'
  ctx.beginPath()
  ctx.moveTo(hx - 70 * s, hy - 20 * s)
  ctx.quadraticCurveTo(hx - 20 * s, hy + 35 * s, hx + 8 * s, hy - 8 * s)
  ctx.quadraticCurveTo(hx - 10 * s, hy - 40 * s, hx - 70 * s, hy - 20 * s)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(hx - 8 * s, hy - 18 * s)
  ctx.quadraticCurveTo(hx + 18 * s, hy + 28 * s, hx + 42 * s, hy - 6 * s)
  ctx.quadraticCurveTo(hx + 20 * s, hy - 38 * s, hx - 8 * s, hy - 18 * s)
  ctx.fill()
  if (hood < 0.4) {
    ctx.fillStyle = 'rgba(255,255,255,0.22)'
    ellipse(ctx, hx - 28 * s, hy - 48 * s, 22 * s, 10 * s)
    ctx.fill()
  }
}

function drawFace(ctx, hx, hy, s, blink, smile, look) {
  ctx.fillStyle = '#f3d7c4'
  ellipse(ctx, hx, hy + 8 * s, 78 * s, 72 * s)
  ctx.fill()

  const eyeOpen = blink > 0.55 ? 0.12 : 1
  const ex = look * 6 * s
  for (const side of [-1, 1]) {
    const exx = hx + side * 26 * s + ex
    const ey = hy + 6 * s
    ctx.fillStyle = '#fff'
    ellipse(ctx, exx, ey, 16 * s, 18 * s * eyeOpen)
    ctx.fill()
    ctx.fillStyle = '#3a2a1a'
    ellipse(ctx, exx + side * 2 * s, ey + 2 * s, 9 * s, 11 * s * eyeOpen)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ellipse(ctx, exx - 4 * s, ey - 4 * s * eyeOpen, 3.2 * s, 3.5 * s * eyeOpen)
    ctx.fill()
    ctx.strokeStyle = '#1a1a22'
    ctx.lineWidth = 3 * s
    ctx.beginPath()
    ctx.moveTo(exx - 16 * s, ey - 16 * s)
    ctx.quadraticCurveTo(exx, ey - 24 * s, exx + 16 * s, ey - 14 * s)
    ctx.stroke()
  }

  ctx.fillStyle = '#e8b8a8'
  ellipse(ctx, hx - 48 * s, hy + 28 * s, 10 * s, 6 * s)
  ctx.fill()
  ellipse(ctx, hx + 48 * s, hy + 28 * s, 10 * s, 6 * s)
  ctx.fill()

  ctx.strokeStyle = '#5a3a32'
  ctx.lineWidth = 3 * s
  ctx.lineCap = 'round'
  ctx.beginPath()
  if (smile > 0.5) {
    ctx.arc(hx, hy + 38 * s, 16 * s, 0.15, Math.PI - 0.15)
  } else {
    ctx.moveTo(hx - 10 * s, hy + 42 * s)
    ctx.quadraticCurveTo(hx, hy + 46 * s, hx + 10 * s, hy + 42 * s)
  }
  ctx.stroke()
}

function drawHood(ctx, hx, hy, s, hood) {
  if (hood <= 0.05) return
  ctx.save()
  ctx.globalAlpha = clamp01(hood)
  ctx.fillStyle = '#1b1528'
  ctx.beginPath()
  ctx.moveTo(hx - 118 * s, hy + 30 * s)
  ctx.quadraticCurveTo(hx - 130 * s, hy - 90 * s, hx, hy - 118 * s)
  ctx.quadraticCurveTo(hx + 130 * s, hy - 90 * s, hx + 118 * s, hy + 30 * s)
  ctx.quadraticCurveTo(hx + 40 * s, hy + 10 * s, hx, hy + 22 * s)
  ctx.quadraticCurveTo(hx - 40 * s, hy + 10 * s, hx - 118 * s, hy + 30 * s)
  ctx.fill()
  ctx.strokeStyle = '#6b3aa8'
  ctx.lineWidth = 8 * s
  ctx.beginPath()
  ctx.moveTo(hx - 100 * s, hy + 8 * s)
  ctx.quadraticCurveTo(hx, hy - 100 * s, hx + 100 * s, hy + 8 * s)
  ctx.stroke()
  ctx.restore()
}

function drawSword(ctx, x, y, ang, glow) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(ang)
  ctx.shadowColor = `rgba(180,120,255,${0.4 + glow * 0.6})`
  ctx.shadowBlur = 18 + glow * 20
  ctx.fillStyle = '#c9a227'
  ctx.fillRect(-8, -12, 16, 28)
  ctx.fillStyle = '#e8eef8'
  ctx.beginPath()
  ctx.moveTo(0, -18)
  ctx.lineTo(10, -18)
  ctx.lineTo(4, -148)
  ctx.lineTo(0, -158)
  ctx.lineTo(-4, -148)
  ctx.lineTo(-10, -18)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#9b7b2a'
  ctx.fillRect(-22, -16, 44, 8)
  ctx.restore()
}

function drawDoll(ctx, pose) {
  const {
    x, y, s = 1, bob = 0, blink = 0, smile = 0, look = 0,
    form = 0, armR = 0, armL = 0, sword = 0, slashGlow = 0, hip = 1
  } = pose
  const by = y + bob
  const hx = x
  const hy = by - 118 * s

  ctx.save()
  ctx.translate(x, by + 150 * s)
  ctx.scale(1, 0.28)
  ctx.globalAlpha = 0.22
  ctx.fillStyle = '#000'
  ellipse(ctx, 0, 0, 90 * s, 40 * s)
  ctx.fill()
  ctx.restore()

  const navy = form < 0.5 ? '#1e2a6b' : '#16121f'
  const gold = '#d4b24a'
  const shirt = form < 0.5 ? '#f4f4f6' : '#2a2438'
  const cape = form

  if (cape > 0.2) {
    ctx.save()
    ctx.globalAlpha = cape
    ctx.fillStyle = '#2a1638'
    ctx.beginPath()
    ctx.moveTo(x - 20 * s, by - 20 * s)
    ctx.quadraticCurveTo(x - 140 * s, by + 40 * s, x - 90 * s, by + 160 * s)
    ctx.quadraticCurveTo(x, by + 130 * s, x + 90 * s, by + 160 * s)
    ctx.quadraticCurveTo(x + 140 * s, by + 40 * s, x + 20 * s, by - 20 * s)
    ctx.fill()
    ctx.strokeStyle = '#6b3aa8'
    ctx.lineWidth = 6 * s
    ctx.stroke()
    ctx.restore()
  }

  ctx.fillStyle = navy
  ctx.beginPath()
  ctx.moveTo(x - 62 * s, by - 8 * s)
  ctx.lineTo(x + 62 * s, by - 8 * s)
  ctx.lineTo(x + 54 * s, by + 118 * s)
  ctx.lineTo(x - 54 * s, by + 118 * s)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = gold
  ctx.lineWidth = 4 * s
  ctx.stroke()

  ctx.fillStyle = shirt
  ctx.beginPath()
  ctx.moveTo(x, by - 10 * s)
  ctx.lineTo(x + 18 * s, by + 70 * s)
  ctx.lineTo(x - 18 * s, by + 70 * s)
  ctx.closePath()
  ctx.fill()

  if (form < 0.5) {
    ctx.fillStyle = '#1a1a22'
    ctx.fillRect(x - 7 * s, by - 4 * s, 14 * s, 78 * s)
    ctx.fillStyle = '#c42b2b'
    ellipse(ctx, x, by + 8 * s, 8 * s, 8 * s)
    ctx.fill()
    ctx.fillStyle = gold
    ctx.beginPath()
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + i * (Math.PI * 2 / 5)
      const r = i % 2 ? 5 * s : 10 * s
      const px = x + Math.cos(a) * r
      const py = by + 8 * s + Math.sin(a) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
  } else {
    ctx.strokeStyle = gold
    ctx.lineWidth = 3 * s
    for (let i = 0; i < 5; i++) {
      ctx.beginPath()
      ctx.moveTo(x - 16 * s, by + 18 * s + i * 16 * s)
      ctx.lineTo(x, by + 28 * s + i * 16 * s)
      ctx.lineTo(x + 16 * s, by + 18 * s + i * 16 * s)
      ctx.stroke()
    }
  }

  ctx.fillStyle = navy
  ctx.fillRect(x - 48 * s, by + 110 * s, 42 * s, 28 * s)
  ctx.fillRect(x + 6 * s, by + 110 * s, 42 * s, 28 * s)
  ctx.strokeStyle = gold
  ctx.strokeRect(x - 48 * s, by + 110 * s, 42 * s, 28 * s)
  ctx.strokeRect(x + 6 * s, by + 110 * s, 42 * s, 28 * s)

  const leftAng = -0.4 + armL
  ctx.save()
  ctx.translate(x - 58 * s, by + 8 * s)
  ctx.rotate(leftAng)
  ctx.fillStyle = navy
  ctx.fillRect(-14 * s, 0, 28 * s, 78 * s)
  ctx.fillStyle = form > 0.5 ? '#2a2438' : '#f3d7c4'
  ellipse(ctx, 0, 88 * s, 16 * s, 16 * s)
  ctx.fill()
  if (form > 0.5) {
    ctx.strokeStyle = gold
    ctx.lineWidth = 3 * s
    ctx.stroke()
  }
  ctx.restore()

  const rightAng = 0.35 + armR
  ctx.save()
  ctx.translate(x + 58 * s, by + 8 * s)
  ctx.rotate(rightAng)
  ctx.fillStyle = navy
  ctx.fillRect(-14 * s, 0, 28 * s, 86 * s)
  ctx.fillStyle = form > 0.5 ? '#2a2438' : '#f3d7c4'
  ellipse(ctx, 0, 96 * s, 16 * s, 16 * s)
  ctx.fill()
  if (sword > 0.2) {
    drawSword(ctx, 4 * s, 100 * s, -1.15 + slashGlow * 0.2, slashGlow)
  }
  if (hip && form < 0.4) {
    ctx.fillStyle = '#f3d7c4'
    ellipse(ctx, 8 * s, 92 * s, 14 * s, 14 * s)
    ctx.fill()
  }
  ctx.restore()

  drawHair(ctx, hx, hy, s, form)
  drawFace(ctx, hx, hy, s, blink, smile, look)
  drawHood(ctx, hx, hy, s, form)
}

function drawSlashArc(ctx, progress) {
  if (progress <= 0 || progress >= 1) return
  const p = easeInOut(progress)
  ctx.save()
  ctx.translate(W * 0.58, H * 0.52)
  ctx.rotate(-0.85)
  const len = 820 * p
  ctx.shadowColor = '#d8b4fe'
  ctx.shadowBlur = 28
  const g = ctx.createLinearGradient(-len / 2, 0, len / 2, 0)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(0.5, 'rgba(255,255,255,0.95)')
  g.addColorStop(1, 'rgba(160,80,255,0)')
  ctx.strokeStyle = g
  ctx.lineWidth = 22
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-len / 2, 0)
  ctx.lineTo(len / 2, 12)
  ctx.stroke()
  ctx.restore()
}

function drawUserPuppet(ctx, img, appear, bounce) {
  if (appear <= 0) return
  const t = clamp01(appear)
  const cx = 118
  const cy = H - 148 + Math.sin(bounce) * 6
  const r = 70 * (0.7 + 0.3 * t)
  ctx.save()
  ctx.globalAlpha = t
  ctx.beginPath()
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2)
  ctx.fillStyle = '#f6e7b4'
  ctx.fill()
  if (img) coverCircle(ctx, img, cx, cy, r)
  else {
    ctx.fillStyle = '#f3d7c4'
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r + 5, 0, Math.PI * 2)
  ctx.strokeStyle = '#7b2cff'
  ctx.lineWidth = 6
  ctx.stroke()

  ctx.font = "bold 40px 'MenuBold', sans-serif"
  ctx.textAlign = 'center'
  ctx.lineWidth = 7
  ctx.strokeStyle = '#1a0030'
  ctx.fillStyle = '#fff'
  ctx.strokeText('¡?!', cx + 96, cy - r - 4)
  ctx.fillText('¡?!', cx + 96, cy - r - 4)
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
  const avatar = avatarBuffer ? await loadImg(lib, avatarBuffer) : null
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reino-'))
  const canvas = lib.createCanvas(W, H)
  const ctx = canvas.getContext('2d')

  for (let i = 0; i < TOTAL; i++) {
    const t = i / (TOTAL - 1)
    ctx.clearRect(0, 0, W, H)

    const idle = t < 0.28
    const windup = t >= 0.28 && t < 0.4
    const slash = t >= 0.4 && t < 0.55
    const morph = clamp01((t - 0.48) / 0.18)
    const surprise = clamp01((t - 0.62) / 0.16)
    const titleA = clamp01(t / 0.1)
    const blink = (i % 14 === 11 || i % 14 === 12) ? 1 : 0
    const bob = Math.sin(i * 0.45) * 8
    const form = easeInOut(morph)

    let armR = -0.15
    let armL = 0.1
    let sword = 0
    let slashGlow = 0
    let smile = form
    let look = 0
    if (idle) {
      armR = -0.2 + Math.sin(i * 0.3) * 0.05
      sword = 0
    } else if (windup) {
      const w = (t - 0.28) / 0.12
      armR = lerp(-0.2, 1.35, easeInOut(w))
      sword = 1
      slashGlow = w
    } else if (slash) {
      const w = (t - 0.4) / 0.15
      armR = lerp(1.35, -1.55, easeInOut(w))
      sword = 1
      slashGlow = 1
    } else {
      armR = form > 0.6 ? -0.9 : -0.4
      armL = form > 0.6 ? 0.55 : 0.1
      sword = 0
      look = form * 0.4
    }

    drawBg(ctx, i, form)
    drawDoll(ctx, {
      x: W * 0.56,
      y: H * 0.52,
      s: 1.12,
      bob,
      blink,
      smile,
      look,
      form,
      armR,
      armL,
      sword,
      slashGlow,
      hip: idle ? 1 : 0
    })
    if (slash) drawSlashArc(ctx, (t - 0.4) / 0.15)
    if (t > 0.42 && t < 0.56) {
      const flash = 1 - Math.abs((t - 0.49) / 0.07)
      ctx.fillStyle = `rgba(255,255,255,${0.5 * clamp01(flash)})`
      ctx.fillRect(0, 0, W, H)
    }
    drawTitle(ctx, titleA)
    drawUserPuppet(ctx, avatar, surprise, i * 0.5)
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
