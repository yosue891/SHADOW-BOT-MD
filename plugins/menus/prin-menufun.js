import fs from 'fs'
import { prepareWAMessageMedia, generateWAMessageFromContent } from "@whiskeysockets/baileys"

const botname = "SHADOW-BOT-MD"
const channelRD = global.channelRD || { id: "0@newsletter", name: "Shadow Channel" }

let handler = async (m, { conn, usedPrefix }) => {
  try {
    const delay = ms => new Promise(res => setTimeout(res, ms))

    let user = global.db.data.users[m.sender] || {}
    let nombre = await conn.getName(m.sender)
    let limite = user.limit || 0
    let totalreg = Object.keys(global.db.data.users).length
    let groupsCount = Object.values(conn.chats).filter(v => v.id.endsWith('@g.us')).length
    let muptime = clockString(process.uptime() * 1000)

    let infoUser = `
🎄 ʜᴏʟᴀ, ${nombre} 🎅
*« La magia de Shadow Garden te desea Feliz Navidad... »* ❄️

*乂 🎄 ɪɴꜰᴏ ᴅᴇʟ ᴜꜱᴜᴀʀɪᴏ 🎅*
┌  ◦ ᴇꜱᴛᴀᴅᴏ: ᴜꜱᴜᴀʀɪᴏ 🕯️
└  ◦ ʟíᴍɪᴛᴇ: ${limite} 🩸

*乂 🕸️ ɪɴꜰᴏ ᴅᴇ ʟᴀ ꜱᴏᴍʙʀᴀ ⚰️*
┌  ◦ ᴄíʀᴄᴜʟᴏꜱ: ${groupsCount} 🏰
│  ◦ ᴛɪᴇᴍᴘᴏ ᴀᴄᴛɪᴠᴏ: ${muptime} ⏳
│  ◦ ᴀʟᴍᴀꜱ: ${totalreg} 👻
└  ◦ ʀᴇɪɴᴏ: ʟɪɴᴜx 🌘
`.trim()

    let comandosOwner = `
*╭──* 🎄 \`JUEGOS NAVIDEÑOS\` *🎅*
*│ ❄️*  .morder @tag
*│ ❄️*  .8ball <pregunta>
*│ ❄️*  .afk [razón]
*│ ❄️*  .gay <@tag>
*│ ❄️*  .lesbiana <@tag>
*│ ❄️*  .pajero <@tag>
*│ ❄️*  .pajera <@tag>
*│ ❄️*  .puto <@tag>
*│ ❄️*  .puta <@tag>
*│ ❄️*  .manco <@tag>
*│ ❄️*  .manca <@tag>
*│ ❄️*  .rata <@tag>
*│ ❄️*  .prostituta <@tag>
*│ ❄️*  .prostituto <@tag>
*│ ❄️*  .confesar <número mensaje>
*│ ❄️*  .consejo
*│ ❄️*  .esclavizar
*│ ❄️*  .liberar
*│ ❄️*  .esclavos
*│ ❄️*  .formarpareja
*│ ❄️*  .formarpareja5
*│ ❄️*  .meme
*│ ❄️*  .nombreshadow *<texto>*
*│ ❄️*  .pedido <mensaje>|<cantidad>
*│ ❄️*  .piropo
*│ ❄️*  .shadowbug
*│ ❄️*  .top *<texto>*
*│ ❄️*  .formartrio @usuario1 @usuario2
*╰─────────────╯*`.trim()

    let finalMenu = infoUser + '\n\n' + comandosOwner
    let videoUrl = 'https://u.pone.rs/xebihqko.jpg'

    let vcard = `BEGIN:VCARD\nVERSION:3.0\nN:;Itachi;;;\nFN:Itachi\nitem1.TEL;waid=13135550002:+1 (313) 555-0002\nitem1.X-ABLabel:Celular\nEND:VCARD`
    let qkontak = {
      key: { fromMe: false, participant: "0@s.whatsapp.net", remoteJid: "status@broadcast" },
      message: { contactMessage: { displayName: "SHADOW-BOT-MD", vcard: vcard } }
    }

    await m.react('🎄')

    let media
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 8000)
      media = await prepareWAMessageMedia({ image: { url: videoUrl } }, { upload: conn.waUploadToServer })
      clearTimeout(t)
    } catch {
      try {
        const ctrl2 = new AbortController()
        const t2 = setTimeout(() => ctrl2.abort(), 8000)
        media = await prepareWAMessageMedia({ video: { url: videoUrl }, gifPlayback: true }, { upload: conn.waUploadToServer })
        clearTimeout(t2)
      } catch {
        media = null
      }
    }

    const msg = generateWAMessageFromContent(m.chat, {
      viewOnceMessage: {
        message: {
          interactiveMessage: {
            body: { text: finalMenu },
            footer: { text: "🎄 " + botname + " 🎅" },
            header: media ? {
              hasMediaAttachment: true,
              imageMessage: media.imageMessage,
              videoMessage: media.videoMessage
            } : undefined,
            nativeFlowMessage: {
              messageVersion: 1,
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
                    display_text: "🕯️ QR 🕸️",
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
    }, { quoted: qkontak })

    await conn.relayMessage(m.chat, msg.message, {})
    await delay(400)

  } catch (e) {
    console.error(e)
    await conn.sendMessage(m.chat, { text: `✘ Un fallo ha surgido en el menú de diversión: ${e.message}` })
  }
}

handler.help = ['menufun']
handler.tags = ['main']
handler.command = ['menufun']
handler.register = true

export default handler

function clockString(ms) {
  const h = isNaN(ms) ? '--' : Math.floor(ms / 3600000)
  const m = isNaN(ms) ? '--' : Math.floor(ms / 60000) % 60
  const s = isNaN(ms) ? '--' : Math.floor(ms / 1000) % 60
  return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':')
                                    }
