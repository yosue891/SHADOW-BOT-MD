import fs from 'fs'
import fetch from 'node-fetch'
import { prepareWAMessageMedia, generateWAMessageFromContent } from "@whiskeysockets/baileys"

const botname = "SHADOW-BOT-MD"

let handler = async (m, { conn, usedPrefix }) => {
  try {
    const delay = ms => new Promise(res => setTimeout(res, ms))

    let user = global.db?.data?.users?.[m.sender] || {}
    let nombre = (await conn.getName(m.sender)) || "Usuario"
    let limite = user.limit || 0
    let totalreg = Object.keys(global.db?.data?.users || {}).length
    let groupsCount = Object.values(conn.chats || {}).filter(v => (v?.id || v?.jid || "").endsWith('@g.us')).length
    let muptime = clockString(process.uptime() * 1000)
    const channelRD = global.channelRD || { id: global.idcanal || "120363403739366547@newsletter", name: "🎄 SHADOW GARDEN • NAVIDAD 🎅" }

    let infoUser = `
🎄 ʜᴏʟᴀ, ${nombre} 🎅
*« La magia de Shadow Garden te desea Feliz Navidad... »* ❄️

*乂 🎄 ɪɴꜰᴏ ᴅᴇʟ ᴜꜱᴜᴀʀɪᴏ 🎅*
┌  ◦ ᴇꜱᴛᴀᴅᴏ: ᴜꜱᴜᴀʀɪᴏ ❄️
└  ◦ ʟíᴍɪᴛᴇ: ${limite} 🎁

*乂 ❄️ ɪɴꜰᴏ ᴅᴇ ʟᴀ ꜱᴏᴍʙʀᴀ 🎅*
┌  ◦ ᴄíʀᴄᴜʟᴏꜱ: ${groupsCount} 🏰
│  ◦ ᴛɪᴇᴍᴘᴏ ᴀᴄᴛɪᴠᴏ: ${muptime} ⏳
│  ◦ ᴜꜱᴜᴀʀɪᴏꜱ: ${totalreg} 👥
└  ◦ ʀᴇɪɴᴏ: ʟɪɴᴜx ❄️
`.trim()

    let comandosHerras = `
*╭──* 🎄 \`HERRAMIENTAS & UTILIDADES\` *🎅*
*│ ❄️* .audivd
*│ ❄️* .comprimir
*│ ❄️* .get
*│ ❄️* .gitclone
*│ ❄️* .githubstalk
*│ ❄️* .ghstalk
*│ ❄️* .github
*│ ❄️* .𝖧𝖽
*│ ❄️* .ibtn
*│ ❄️* .imgbbshadow
*│ ❄️* .inspect <enlace>
*│ ❄️* .inspeccionar <enlace>
*│ ❄️* .idgp
*│ ❄️* .gp
*│ ❄️* .nombre
*│ ❄️* .ptv
*│ ❄️* .quozio
*│ ❄️* .reduce
*│ ❄️* .reducir
*│ ❄️* .remover
*│ ❄️* .removebg
*│ ❄️* .ssweb
*│ ❄️* .ss
*│ ❄️* .toimg
*│ ❄️* .tourl [servicio]
*│ ❄️* .translate
*│ ❄️* .ver
*│ ❄️* .whatmusic
*│ ❄️* .wiki <texto>
*│ ❄️* .wikipedia <texto>
*│ ❄️* .userptv
*│ ❄️* .say
*╰─────────────╯*`.trim()

    let finalMenu = infoUser + '\n\n' + comandosHerras
    let imagen = 'https://u.pone.rs/qbqpzjyf.jpg'

    await m.react('🎄')

    let media = null
    let imageBuffer = null
    try {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), 8000)
      const res = await fetch(imagen, { signal: controller.signal })
      clearTimeout(t)
      if (res.ok) {
        imageBuffer = Buffer.from(await res.arrayBuffer())
        media = await prepareWAMessageMedia({ image: imageBuffer }, { upload: conn.waUploadToServer })
      }
    } catch {
      try {
        media = await prepareWAMessageMedia({ image: { url: imagen } }, { upload: conn.waUploadToServer })
      } catch {
        media = null
      }
    }

    let sent = false
    try {
      const quotedMsg = (m && m.message) ? m : undefined
      const msg = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
          message: {
            interactiveMessage: {
              body: { text: finalMenu },
              footer: { text: "🎄 " + (global.botname || botname) + " 🎅" },
              header: media ? {
                hasMediaAttachment: true,
                imageMessage: media.imageMessage
              } : undefined,
              nativeFlowMessage: {
                buttons: [
                  {
                    name: "cta_url",
                    buttonParamsJson: JSON.stringify({
                      display_text: "🎄 Canal Oficial 🎅",
                      url: "https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O"
                    })
                  },
                  {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                      display_text: "💻 Code 🎄",
                      id: `${usedPrefix}code`
                    })
                  },
                  {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                      display_text: "❄️ Ping ⚡",
                      id: `${usedPrefix}ping`
                    })
                  },
                  {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                      display_text: "❄️ QR 🎄",
                      id: `${usedPrefix}qr`
                    })
                  },
                  {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                      display_text: "👑 Lord Shadow 🎅",
                      id: `${usedPrefix}owner`
                    })
                  }
                ]
              },
              contextInfo: {
                mentionedJid: [m.sender],
                isForwarded: true,
                forwardingScore: 999,
                forwardedNewsletterMessageInfo: {
                  newsletterJid: channelRD.id,
                  serverMessageId: '',
                  newsletterName: channelRD.name
                }
              }
            }
          }
        }
      }, { userJid: conn.user?.id || conn.user?.jid, quoted: quotedMsg })

      if (conn.relayMessage) {
        await conn.relayMessage(m.chat, msg.message, {})
        sent = true
      }
    } catch (relayErr) {
      console.warn('[MENU HERRAS] Error en relayMessage, usando fallback:', relayErr?.message)
    }

    // Fallback asegurado: si el cliente no soporta mensajes interactivos o falló el relay
    if (!sent) {
      if (imageBuffer) {
        await conn.sendMessage(
          m.chat,
          {
            image: imageBuffer,
            caption: finalMenu,
            footer: "🎄 " + (global.botname || botname) + " 🎅"
          },
          { quoted: m }
        )
      } else {
        await conn.sendMessage(
          m.chat,
          {
            image: { url: imagen },
            caption: finalMenu,
            footer: "🎄 " + (global.botname || botname) + " 🎅"
          },
          { quoted: m }
        )
      }
    }

    await delay(300)

  } catch (e) {
    console.error('[MENU HERRAS ERROR]', e)
    await conn.sendMessage(m.chat, { text: `✘ Un fallo ha surgido en el menú de herramientas: ${e.message}` }, { quoted: m })
  }
}

handler.help = ['menuherramientas', 'menuherras', 'herramientas', 'tools']
handler.tags = ['main']
handler.command = ['menuherramientas', 'menuherras', 'herramientas', 'tools', 'menuherramienta']
handler.register = true

export default handler

function clockString(ms) {
  const h = isNaN(ms) ? '--' : Math.floor(ms / 3600000)
  const m = isNaN(ms) ? '--' : Math.floor(ms / 60000) % 60
  const s = isNaN(ms) ? '--' : Math.floor(ms / 1000) % 60
  return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':')
}
