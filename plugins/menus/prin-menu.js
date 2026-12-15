import moment from "moment-timezone"
import fs from "fs"
import { dirname, join } from "path"
import { fileURLToPath } from "url"
import fetch from "node-fetch"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const baileysMod = await import("@whiskeysockets/baileys")
const prepareWAMessageMedia =
  baileysMod.prepareWAMessageMedia ||
  baileysMod.default?.prepareWAMessageMedia

if (typeof prepareWAMessageMedia !== "function") {
  throw new Error("Tu versión de Baileys no expone prepareWAMessageMedia")
}

function clockString(ms) {
  let h = isNaN(ms) ? "--" : Math.floor(ms / 3600000)
  let m = isNaN(ms) ? "--" : Math.floor(ms / 60000) % 60
  let s = isNaN(ms) ? "--" : Math.floor(ms / 1000) % 60
  return [h, m, s].map((v) => v.toString().padStart(2, "0")).join(":")
}

async function getBufferFromUrl(url, timeoutMs = 8000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const r = await fetch(url, { signal: controller.signal })
    if (!r.ok) throw new Error(`No se pudo descargar: ${url}`)
    const arrayBuffer = await r.arrayBuffer()
    return Buffer.from(arrayBuffer)
  } finally {
    clearTimeout(timer)
  }
}

let handler = async (m, { conn, usedPrefix }) => {
  try {
    const userData = global.db?.data?.users?.[m.sender] || {}
    const isRegistered = !!userData.registered

    const tz = "America/Tegucigalpa"
    const time = moment.tz(tz).format("HH:mm:ss")
    const date = moment.tz(tz).format("DD/MM/YYYY")
    const uptime = clockString(process.uptime() * 1000)

    const tagUser = "@" + m.sender.split("@")[0]
    const name = (await conn.getName(m.sender)) || "User"
    const meName =
      (await conn.getName(conn.user?.id || conn.user?.jid || "")) ||
      global.botname ||
      "Bot"

    let profilePic
    try {
      profilePic = await conn.profilePictureUrl(m.sender, "image")
    } catch {
      profilePic = "https://i.ibb.co/3NfYh9k/default-avatar.png"
    }
    if (!profilePic) profilePic = "https://i.ibb.co/3NfYh9k/default-avatar.png"

    let botNameToShow = global.botname || meName
    let bannerUrl = "https://u.pone.rs/qbqpzjyf.jpg"

    const channelUrl = "https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O"
    const botType = (conn.user?.jid || "") === (global.conn?.user?.jid || "") ? "Principal" : "Sub-Bot"

    const senderBotNumber = (conn.user?.jid || "").split("@")[0]
    let configPath
    if ((conn.user?.jid || "") === (global.conn?.user?.jid || "")) configPath = join("./Sessions", "config.json")
    else configPath = join("./Sessions/SubBot", senderBotNumber, "config.json")

    if (configPath && fs.existsSync(configPath)) {
      try {
        const botConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"))
        if (botConfig?.name) botNameToShow = botConfig.name
        if (botConfig?.banner) bannerUrl = botConfig.banner
      } catch {}
    }

    const infoUser = [
      "─┈➤ 🎄 *`USUARIO SOMBRÍO`* 🎅",
      `𔓕 *Nombre*   : ${name}`,
      `𔓕 *Tag*      : ${tagUser}`,
      `𔓕 *Registro*    : ${isRegistered ? "🎄 Registrado" : "❌ Sin registrar"}`
    ].join("\n")

    const infoBot = [
      "╭──┈ 🎄 *`SHADOW GARDEN • NAVIDAD`* 🎅",
      `│ 🎄 *Nombre*  : ${botNameToShow}`,
      `│ 🎅 *Tipo*  : ${botType}`,
      `│ ❄️ *Prefijo* : ${usedPrefix}`,
      `│ ⏱️ *Activo* : ${uptime}`,
      `│ 🎁 *Hora*    : ${time}`,
      `│ ⛄ *Fecha*   : ${date}`,
      "╰─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─"
    ].join("\n")

    const menuText = [
      `¡Feliz Navidad, *${tagUser}*! 🎄`,
      `Bienvenido a *${botNameToShow}* 🎅`,
      `_« La magia de las sombras ilumina esta Navidad... »_ ❄️`,
      ``,
      infoUser,
      ``,
      infoBot,
      ``,
      ` 🎄 *\`CANAL OFICIAL\`* 🎅`,
      `❄️ ${channelUrl}`
    ].join("\n")

    const thumbBuffer = await getBufferFromUrl(bannerUrl).catch(() => null)

    let media = null
    if (thumbBuffer) {
      try {
        media = await prepareWAMessageMedia(
          { image: thumbBuffer },
          { upload: conn.waUploadToServer }
        )
      } catch (e) {
        console.error('Error preparando media del menú:', e)
        media = null
      }
    }

    const sections = [
      {
        title: "👑 MAESTRO SUPREMO (OWNER)",
        highlight_label: "🎄",
        rows: [
          { title: "Menú Owner", description: "Comandos exclusivos del Creador", id: `${usedPrefix}menuowner`, rowId: `${usedPrefix}menuowner` }
        ]
      },
      {
        title: "🎄 COMANDOS Y CATEGORÍAS 🎅",
        highlight_label: "🕯️",
        rows: [
          { title: "Menú Grupos", description: "Comandos para administración de grupos", id: `${usedPrefix}menugrupo`, rowId: `${usedPrefix}menugrupo` },
          { title: "Menú Descargas", description: "Descargar multimedia y contenido", id: `${usedPrefix}menudescargas`, rowId: `${usedPrefix}menudescargas` },
          { title: "Menú Fun", description: "Entretenimiento y juegos divertidos", id: `${usedPrefix}menufun`, rowId: `${usedPrefix}menufun` },
          { title: "Menú Gacha", description: "Obtención de personajes y waifus", id: `${usedPrefix}menugacha`, rowId: `${usedPrefix}menugacha` },
          { title: "Menú IA", description: "Asistentes e Inteligencia Artificial", id: `${usedPrefix}menuia`, rowId: `${usedPrefix}menuia` },
          { title: "Menú Herramientas", description: "Herramientas y utilidades", id: `${usedPrefix}menuherramientas`, rowId: `${usedPrefix}menuherramientas` },
          { title: "Menú Anime", description: "Imágenes y comandos de anime", id: `${usedPrefix}menuanime`, rowId: `${usedPrefix}menuanime` }
        ]
      }
    ]

    const nativeFlowPayload = {
      body: { text: `🎄 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • ${botNameToShow} 🎅` },
      footer: { text: menuText },
      header: media ? {
        title: `🎄 ${botNameToShow} 🎅`,
        subtitle: `👤 ${name} • ⏱ ${uptime}`,
        hasMediaAttachment: true,
        imageMessage: media.imageMessage
      } : undefined,
      nativeFlowMessage: {
        messageVersion: 1,
        buttons: [
          {
            name: "single_select",
            buttonParamsJson: JSON.stringify({
              title: "📜 Menus disponibles",
              sections
            })
          },
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({ display_text: "🚀 Ping", id: `${usedPrefix}ping` })
          },
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({ display_text: "📝 Registrarse", id: `${usedPrefix}reg` })
          },
          {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({ display_text: "🍁 Canal", url: channelUrl, merchant_url: channelUrl })
          },
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({ display_text: "📜 Menu Completo", id: `${usedPrefix}allmenu` })
          }
        ],
        messageParamsJson: JSON.stringify({
          bottom_sheet: {
            list_title: "🐢 Sub-Menús Disponibles",
            button_title: "🍄 Menu List",
            in_thread_buttons_limit: 2,
            divider_indices: [1, 2, 3, 999]
          }
        })
      },
      contextInfo: { mentionedJid: [m.sender], forwardingScore: 777, isForwarded: true }
    }

    await conn.relayMessage(
      m.chat,
      { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: nativeFlowPayload } } },
      { quoted: m }
    )
  } catch (e) {
    console.error(e)
    await m.reply(`Error: ${e?.message || e}`)
  }
}

handler.command = ["help", "menu", "m"]
export default handler
