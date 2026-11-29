import ws from "ws"
import axios from "axios"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { generateWAMessageContent, generateWAMessageFromContent, proto } from '@whiskeysockets/baileys'

const IMAGEN_CARRUSEL = "https://cdn.dix.lat/me/ih8l_20261121-r2x1-9lja-a8c2.jpg"
const CANAL_OFICIAL = "https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O"
const MAX_SUBBOTS = 20

function drawCrown(ctx, x, y, width, height) {
  ctx.save()
  ctx.translate(x, y)
  ctx.shadowColor = "rgba(0, 0, 0, 0.65)"
  ctx.shadowBlur = 10

  const grad = ctx.createLinearGradient(0, -height, 0, 0)
  grad.addColorStop(0, "#FFE082")
  grad.addColorStop(0.5, "#FFD54F")
  grad.addColorStop(1, "#FFA000")
  ctx.fillStyle = grad
  ctx.strokeStyle = "#FF8F00"
  ctx.lineWidth = Math.max(2, Math.round(width * 0.03))

  ctx.beginPath()
  const hw = width / 2
  ctx.moveTo(-hw, 0)
  ctx.lineTo(-hw * 0.9, -height * 0.7)
  ctx.lineTo(-hw * 0.45, -height * 0.35)
  ctx.lineTo(0, -height)
  ctx.lineTo(hw * 0.45, -height * 0.35)
  ctx.lineTo(hw * 0.9, -height * 0.7)
  ctx.lineTo(hw, 0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  const jewelR = Math.max(3, Math.round(width * 0.04))
  ctx.fillStyle = "#E91E63"
  ctx.beginPath()
  ctx.arc(0, -height + jewelR, jewelR, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = "#2196F3"
  ctx.beginPath()
  ctx.arc(-hw * 0.9, -height * 0.7 + jewelR * 0.8, jewelR * 0.8, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = "#2196F3"
  ctx.beginPath()
  ctx.arc(hw * 0.9, -height * 0.7 + jewelR * 0.8, jewelR * 0.8, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

async function composeSubBotCardImage(conn, bot) {
  const fallbackImage = IMAGEN_CARRUSEL
  const userJid = bot.jid || (bot.number ? `${bot.number}@s.whatsapp.net` : null)

  let ppBuffer = null
  if (userJid) {
    try {
      const ppUrlPromise = conn?.profilePictureUrl?.(userJid, 'image').catch(() => null)
      const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(null), 3000))
      let ppUrl = await Promise.race([ppUrlPromise, timeoutPromise])

      if (!ppUrl && bot.sock?.profilePictureUrl) {
        ppUrl = await bot.sock.profilePictureUrl(userJid, 'image').catch(() => null)
      }

      if (ppUrl) {
        const res = await axios.get(ppUrl, { responseType: 'arraybuffer', timeout: 4000 })
        if (res?.data && res.data.length > 500) {
          ppBuffer = Buffer.from(res.data)
        }
      }
    } catch (e) {
      console.warn(`[bots] No se pudo obtener foto de perfil para ${bot.name}:`, e?.message)
    }
  }

  try {
    let ppImg = null
    if (ppBuffer) {
      try {
        ppImg = await loadImage(ppBuffer)
      } catch {}
    }

    const W = 600
    const H = 600
    const canvas = createCanvas(W, H)
    const ctx = canvas.getContext("2d")

    if (ppImg) {
      // Fondo atmosférico usando la foto de perfil del subbot
      ctx.drawImage(ppImg, 0, 0, W, H)

      // Capa oscura translúcida para contraste
      const grad = ctx.createLinearGradient(0, 0, 0, H)
      grad.addColorStop(0, "rgba(5, 10, 25, 0.45)")
      grad.addColorStop(0.5, "rgba(10, 15, 30, 0.25)")
      grad.addColorStop(1, "rgba(5, 10, 25, 0.75)")
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, W, H)

      // Avatar circular centrado con la foto de perfil nítida del subbot
      const r = Math.round(W * 0.28)
      const cx = Math.round(W / 2)
      const cy = Math.round(H / 2)

      // Resplandor exterior neón
      ctx.save()
      ctx.shadowColor = "rgba(0, 229, 255, 0.85)"
      ctx.shadowBlur = 24
      ctx.beginPath()
      ctx.arc(cx, cy, r + 6, 0, Math.PI * 2)
      ctx.fillStyle = "#00E5FF"
      ctx.fill()
      ctx.restore()

      // Borde dorado
      ctx.beginPath()
      ctx.arc(cx, cy, r + 3.5, 0, Math.PI * 2)
      ctx.fillStyle = "#FFD700"
      ctx.fill()

      // Recorte circular con la foto de perfil
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(ppImg, cx - r, cy - r, r * 2, r * 2)
      ctx.restore()

      // Corona / emblema superior sobre el avatar
      drawCrown(ctx, cx, cy - r + Math.round(r * 0.1), r * 0.95, r * 0.58)

      return canvas.toBuffer("image/jpeg", { quality: 0.92 })
    }

    // Si no tiene foto de perfil cargada, generar tarjeta con fallback
    let bg = null
    try {
      const res = await axios.get(fallbackImage, { responseType: 'arraybuffer', timeout: 5000 })
      bg = await loadImage(Buffer.from(res.data))
    } catch {}

    if (bg) {
      ctx.drawImage(bg, 0, 0, W, H)
    } else {
      ctx.fillStyle = "#0f172a"
      ctx.fillRect(0, 0, W, H)
    }

    const r = Math.round(W * 0.24)
    const cx = Math.round(W / 2)
    const cy = Math.round(H * 0.38)

    ctx.save()
    ctx.shadowColor = "rgba(0, 0, 0, 0.75)"
    ctx.shadowBlur = 18
    ctx.beginPath()
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
    ctx.fillStyle = "#00E5FF"
    ctx.fill()
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.clip()

    ctx.fillStyle = "#334155"
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2)

    ctx.fillStyle = "#94A3B8"
    const headRadius = r * 0.38
    const headY = cy - r * 0.22
    ctx.beginPath()
    ctx.arc(cx, headY, headRadius, 0, Math.PI * 2)
    ctx.fill()

    const torsoY = cy + r * 0.72
    ctx.beginPath()
    ctx.ellipse(cx, torsoY, r * 0.82, r * 0.58, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    drawCrown(ctx, cx, cy - r + Math.round(r * 0.1), r * 0.95, r * 0.58)

    return canvas.toBuffer("image/jpeg", { quality: 0.92 })
  } catch (err) {
    console.warn(`[bots] Falló composición de imagen para ${bot.name}:`, err?.message)
    if (ppBuffer) return ppBuffer
    try {
      const res = await axios.get(fallbackImage, { responseType: 'arraybuffer', timeout: 5000 })
      return Buffer.from(res.data)
    } catch {
      return null
    }
  }
}

function convertirMsADiasHorasMinutosSegundos(ms) {
  const segundos = Math.floor(Math.max(0, Number(ms) || 0) / 1000)
  const minutos = Math.floor(segundos / 60)
  const horas = Math.floor(minutos / 60)
  const días = Math.floor(horas / 24)
  const segRest = segundos % 60
  const minRest = minutos % 60
  const horasRest = horas % 24
  let resultado = ""
  if (días) resultado += `${días}d `
  if (horasRest) resultado += `${horasRest}h `
  if (minRest) resultado += `${minRest}m `
  if (segRest) resultado += `${segRest}s`
  return resultado.trim() || 'menos de 1s'
}

function normalizarJid(user) {
  for (const value of [user?.jid, user?.id]) {
    if (typeof value !== 'string') continue
    const match = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us|lid)$/.exec(value)
    if (match) return `${match[1]}@${match[2] === 'c.us' ? 's.whatsapp.net' : match[2]}`
  }
  return null
}

function estaAbierto(sock) {
  const socket = sock?.ws
  const state = socket?.socket?.readyState ?? socket?.readyState
  return state != null ? state === ws.OPEN : socket?.isOpen === true
}

const handler = async (m, { conn, usedPrefix = '.' }) => {
  try {
    await m?.react?.("🎄").catch(() => null)

    const principalJid = normalizarJid(global.conn?.user)
    const vistos = new Set()
    const conectados = (Array.isArray(global.conns) ? global.conns : []).flatMap(sock => {
      const jid = normalizarJid(sock?.user)
      if (!jid || !estaAbierto(sock) || jid === principalJid || vistos.has(jid)) return []
      vistos.add(jid)
      const inicio = Number(sock.uptime)
      return [{
        jid,
        sock,
        number: jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : null,
        name: String(sock.user?.name || `Sub-Bot ${vistos.size}`).slice(0, 100),
        uptime: Number.isFinite(inicio) && inicio > 0
          ? convertirMsADiasHorasMinutosSegundos(Date.now() - inicio)
          : 'No disponible',
      }]
    })

    const resumen = `🎄 *Sub-Bots Navideños conectados: ${conectados.length}/${MAX_SUBBOTS}* 🎅`
    if (!conectados.length) {
      return m.reply(
        `${resumen}\n\n` +
        `No hay sub-bots navideños activos en este momento.\n` +
        `👉 Usa *${usedPrefix}code* o *${usedPrefix}qr* para vincular un sub-bot.`
      )
    }

    const describir = (bot, i) => [
      `🎄 *Sub-Bot Navideño ${i + 1}* 🎅`,
      `🕯️ Nombre: *${bot.name}*`,
      bot.number ? `🔢 Enlace: https://wa.me/${bot.number}` : `🔢 ID: ${bot.jid}`,
      `⏳ Tiempo activo: ${bot.uptime}`,
      `🛡️ Estado: Conectado y Activo ⚡`
    ].join('\n')

    const enviarLista = async () => {
      const lista = conectados.map((bot, i) => describir(bot, i)).join('\n\n')
      await conn.sendMessage(m.chat, {
        text: `📜🎄 *Lista de Sub-Bots Navideños Conectados*\n\n${lista}\n\n> 🎁 Usa *${usedPrefix}code* o *${usedPrefix}qr* para vincular tu sub-bot.`
      }, { quoted: m })
    }

    const cardPromises = conectados.map(async (bot, i) => {
      try {
        const imageBuffer = await composeSubBotCardImage(conn, bot)
        if (!imageBuffer) return null

        const { imageMessage } = await generateWAMessageContent(
          { image: imageBuffer },
          { upload: conn.waUploadToServer }
        )

        const buttons = [
          ...(bot.number ? [{
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
              display_text: `💬 Chatear con ${bot.name}`,
              url: `https://wa.me/${bot.number}?text=Hola+${encodeURIComponent(bot.name)},+vengo+desde+Shadow+Bot.`
            })
          }] : []),
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
              display_text: "🎄 Ser Sub-Bot 🎅",
              id: `${usedPrefix}code`
            })
          },
          {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
              display_text: "📢 Canal Oficial 🎅",
              url: CANAL_OFICIAL
            })
          }
        ]

        return {
          body: {
            text: `🎄 Sub-Bot: *${bot.name}* 🎅\n` +
                  (bot.number ? `📱 WhatsApp: https://wa.me/${bot.number}\n` : `🔢 ID: ${bot.jid}\n`) +
                  `⏳ Tiempo activo: ${bot.uptime}\n` +
                  `🛡️ Estado: Conectado y Activo ⚡`
          },
          footer: {
            text: "🎄 SHADOW GARDEN • SUB-BOTS 🎅"
          },
          header: {
            title: `🎄 ${bot.name} 🎅`,
            hasMediaAttachment: true,
            imageMessage
          },
          nativeFlowMessage: {
            buttons
          }
        }
      } catch (err) {
        console.warn(`[bots] Error preparando tarjeta para ${bot.name}:`, err?.message)
        return null
      }
    })

    const cardResults = await Promise.all(cardPromises)
    const cards = cardResults.filter(Boolean)

    if (!cards.length) {
      return await enviarLista()
    }

    const content = {
      viewOnceMessage: {
        message: {
          messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
          interactiveMessage: {
            body: { text: `${resumen}\nDesliza para ver los sub-bots conectados.` },
            footer: { text: "🎄 Desliza el carrusel de Sub-Bots 🎅" },
            header: { hasMediaAttachment: false },
            carouselMessage: {
              cards,
              messageVersion: 1
            }
          }
        }
      }
    }

    const quotedForRelay = (m?.key && m?.message) ? m : undefined
    const messageContent = generateWAMessageFromContent(
      m.chat,
      proto.Message.fromObject(content),
      {
        quoted: quotedForRelay,
        userJid: conn.user?.id || conn.user?.jid
      }
    )

    const additionalNodes = [
      {
        tag: 'biz',
        attrs: {},
        content: [
          {
            tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' },
            content: [
              {
                tag: 'native_flow',
                attrs: { v: '9', name: 'mixed' },
                content: []
              }
            ]
          }
        ]
      }
    ]

    await conn.relayMessage(m.chat, messageContent.message, {
      messageId: messageContent.key.id,
      additionalNodes
    })

    await m?.react?.("✅").catch(() => null)

  } catch (error) {
    console.error("[BOTS CAROUSEL ERROR]", error)
    const lista = (Array.isArray(global.conns) ? global.conns : []).map((sock, i) => {
      const jid = sock?.user?.id || sock?.user?.jid || `Sub-Bot ${i + 1}`
      return `• ${jid}`
    }).join('\n')
    await m.reply(`⚠︎ No se pudo enviar el carrusel interactivo:\n\n${lista}`)
  }
}

handler.tags = ["socket"]
handler.help = ["bots"]
handler.command = ["botlist", "listbots", "bots"]

export { convertirMsADiasHorasMinutosSegundos, MAX_SUBBOTS, CANAL_OFICIAL, IMAGEN_CARRUSEL, composeSubBotCardImage }
export default handler
