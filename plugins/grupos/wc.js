import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { renderWelcomeCard, renderGoodbyeCard } from '../../lib/welcome-card.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_BG = 'https://u.pone.rs/glqjtzaj.jpg'
const LOCAL_BG = path.join(__dirname, '..', '..', 'lib', 'welcome-bg.jpg')
const LOCAL_AVATAR = path.join(__dirname, '..', '..', 'lib', 'catalogo.jpg')
const LOCAL_WELCOME_AUDIO = path.join(__dirname, '..', '..', 'lib', 'welcome.m4a')
const LOCAL_GOODBYE_AUDIO = path.join(__dirname, '..', '..', 'lib', 'goodbye.m4a')

function parseArgs(text) {
  const args = {}
  const regex = /--(\w+)=(?:\"([^\"]*)\"|'([^']*)'|(\S+))/g
  let match
  while ((match = regex.exec(text)) !== null) {
    const key = match[1]
    const value = match[2] ?? match[3] ?? match[4]
    args[key] = value
  }
  return args
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  try {
    await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } })

    const isGoodbye = ['goodbye', 'bye', 'despedida'].includes(command.toLowerCase())
    const mentioned = m.mentionedJid && m.mentionedJid.length > 0 ? m.mentionedJid[0] : null
    const quoted = m.quoted ? m.quoted.sender : null
    const targetJid = mentioned || quoted || m.sender
    const targetNumber = targetJid.split('@')[0].split(':')[0].replace(/[^0-9]/g, '') || targetJid.split('@')[0]

    let profileUrl = null
    try {
      profileUrl = await conn.profilePictureUrl(targetJid, 'image')
    } catch (e) {
      profileUrl = fs.existsSync(LOCAL_AVATAR) ? LOCAL_AVATAR : null
    }

    const groupMetadata = m.isGroup ? await conn.groupMetadata(m.chat).catch(() => ({})) : {}
    const groupName = groupMetadata?.subject || 'Shadow Garden'
    const groupParticipants = groupMetadata?.participants ? groupMetadata.participants.length : 1
    const groupSize = `${groupParticipants}`
    let groupUrl = null
    if (m.isGroup) {
      try { groupUrl = await conn.profilePictureUrl(m.chat, 'image') } catch {}
    }

    const opts = parseArgs(text || '')

    let imageBuffer = null
    try {
      if (isGoodbye) {
        imageBuffer = await renderGoodbyeCard({
          backgroundUrl: opts.bg || DEFAULT_BG,
          groupUrl,
          artUrl: opts.bg || DEFAULT_BG,
          avatarUrl: profileUrl,
          title: opts.texto1 || 'Adiós',
          username: `@${targetNumber}`,
          groupName: opts.texto2 || groupName,
          footerLine: opts.texto3 || `Quedan ${groupSize}`
        })
      } else {
        imageBuffer = await renderWelcomeCard({
          backgroundUrl: opts.bg || DEFAULT_BG,
          groupUrl,
          artUrl: opts.bg || DEFAULT_BG,
          avatarUrl: profileUrl,
          title: opts.texto1 || 'Bienvenido',
          eyebrow: opts.marca || 'S H A D O W  G A R D E N',
          username: `@${targetNumber}`,
          groupName: opts.texto2 || groupName,
          footerLine: opts.texto3 || `#${groupSize}`
        })
      }
    } catch (renderError) {
      console.warn('[welcome-banner] Falló render canvas, usando respaldo local:', renderError.message)
      if (fs.existsSync(LOCAL_BG)) {
        imageBuffer = fs.readFileSync(LOCAL_BG)
      } else {
        imageBuffer = { url: DEFAULT_BG }
      }
    }

    const fecha = new Date().toLocaleDateString('es-ES', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long', year: 'numeric' })
    const desc = groupMetadata?.desc?.toString() || 'Sin descripción'
    const chat = (m.isGroup && global.db?.data?.chats?.[m.chat]) || {}

    let caption = ''

    if (isGoodbye) {
      const defaultBye = 'Ha abandonado la orden. Que las sombras guíen su nuevo camino.'
      const hasCustomBye = !!(chat?.sBye?.trim() || chat?.sGoodbye?.trim() || chat?.sDespedida?.trim())
      const rawBye = hasCustomBye ? (chat.sBye || chat.sGoodbye || chat.sDespedida) : defaultBye
      const mensaje = rawBye
        .replace(/@{usuario}/gi, `@${targetNumber}`)
        .replace(/{usuario}/gi, `@${targetNumber}`)
        .replace(/{user}/gi, `@${targetNumber}`)
        .replace(/{grupo}/gi, `*${groupName}*`)
        .replace(/{group}/gi, `*${groupName}*`)
        .replace(/{desc}/gi, `*${desc}*`)
        .replace(/{miembros}/gi, `${groupSize}`)
        .replace(/{fecha}/gi, `${fecha}`)

      if (hasCustomBye) {
        caption = mensaje
      } else {
        const formattedMensaje = mensaje.split('\n').join('\n> ')
        caption = `> ── ⚔️ *SHADOW GARDEN* ⚔️ ──
> ​
> 🥀 *UNA SOMBRA SE HA DESVANECIDO*
> ​
> ◈ 👤 *Identificación:* @${targetNumber}
> ◈ 🏰 *Sector:* *${groupName}*
> ◈ 👥 *Fuerza restante:* ${groupSize} unidades
> ◈ 📜 *Mensaje:* ${formattedMensaje}
> ◈ ⏳ *Registro:* ${fecha}
> ​
> ⛓️ _« La oscuridad ha borrado todo su rastro. »_`
      }
    } else {
      const defaultWelcome = '¡Bienvenido/a a las sombras! Que tu estancia sea legendaria.'
      const hasCustomWelcome = !!(chat?.sWelcome?.trim() || chat?.sBienvenida?.trim())
      const rawWelcome = hasCustomWelcome ? (chat.sWelcome || chat.sBienvenida) : defaultWelcome
      const mensaje = rawWelcome
        .replace(/@{usuario}/gi, `@${targetNumber}`)
        .replace(/{usuario}/gi, `@${targetNumber}`)
        .replace(/{user}/gi, `@${targetNumber}`)
        .replace(/{grupo}/gi, `*${groupName}*`)
        .replace(/{group}/gi, `*${groupName}*`)
        .replace(/{desc}/gi, `${desc}`)
        .replace(/{miembros}/gi, `${groupSize}`)
        .replace(/{fecha}/gi, `${fecha}`)

      if (hasCustomWelcome) {
        caption = mensaje
      } else {
        const formattedMensaje = mensaje.split('\n').join('\n> ')
        caption = `> ── ⚔️ *SHADOW GARDEN* ⚔️ ──
> ​
> 🗡️ *TARJETA DE BIENVENIDA*
> ​
> ◈ 👤 *Recluta:* @${targetNumber}
> ◈ 🏰 *Sector:* *${groupName}*
> ◈ 👥 *Fuerza total:* ${groupSize} miembros
> ◈ 📜 *Mensaje:* ${formattedMensaje}
> ◈ ⏳ *Registro:* ${fecha}
> ​
> ⛓️ _« I am atomic... The eminence in shadow. »_`
      }
    }

    const canalId = global.channelRD?.id || global.idcanal || '120363403739366547@newsletter'
    const canalName = global.channelRD?.name || global.botname || 'SHADOW-BOT'

    const contextInfo = {
      mentionedJid: [targetJid],
      isForwarded: true,
      forwardingScore: 1,
      forwardedNewsletterMessageInfo: {
        newsletterJid: canalId,
        serverMessageId: 100,
        newsletterName: canalName
      }
    }

    const ownerJid = conn.user?.jid
      ? (conn.user.jid.split('@')[0].split(':')[0] + '@s.whatsapp.net')
      : (global.owner?.[0]?.[0] ? `${global.owner[0][0]}@s.whatsapp.net` : '584242773183@s.whatsapp.net')

    const thumb = fs.existsSync(LOCAL_AVATAR)
      ? fs.readFileSync(LOCAL_AVATAR)
      : (Buffer.isBuffer(global.catalogo) ? global.catalogo : null)

    const fkontak = {
      key: {
        participants: '0@s.whatsapp.net',
        remoteJid: 'status@broadcast',
        fromMe: false,
        id: 'ShadowGardenCatalog'
      },
      message: {
        productMessage: {
          product: {
            productImage: thumb ? {
              mimetype: 'image/jpeg',
              jpegThumbnail: thumb
            } : undefined,
            title: !isGoodbye ? '⚔️ BIENVENIDO A SHADOW GARDEN ⚔️' : '🥀 DESPEDIDA DE SHADOW GARDEN 🥀',
            description: !isGoodbye ? 'Recluta de la Orden de las Sombras' : 'Una sombra ha abandonado el grupo navideño',
            currencyCode: 'USD',
            priceAmount1000: '0',
            retailerId: 'ShadowGarden',
            productImageCount: 1
          },
          businessOwnerJid: ownerJid
        }
      }
    }

    let sent = false
    try {
      await conn.sendMessage(m.chat, {
        product: {
          productImage: imageBuffer,
          productId: !isGoodbye ? 'welcome-001' : 'goodbye-001',
          title: !isGoodbye ? '⚔️ BIENVENIDO A SHADOW GARDEN ⚔️' : '🥀 DESPEDIDA DE SHADOW GARDEN 🥀',
          description: !isGoodbye ? 'Recluta de la Orden de las Sombras' : 'Una sombra ha abandonado el grupo navideño',
          currencyCode: 'USD',
          priceAmount1000: '0',
          retailerId: '1677',
          url: 'https://github.com/yosue891/SHADOW-BOT-MD',
          productImageCount: 1
        },
        businessOwnerJid: ownerJid,
        body: caption,
        caption,
        mentions: [targetJid],
        contextInfo
      }, { quoted: fkontak })
      sent = true
    } catch (errProd) {
      console.warn('[wc] Falló envío en formato producto catálogo:', errProd?.message || errProd)
    }

    if (!sent) {
      await conn.sendMessage(m.chat, {
        image: imageBuffer,
        caption,
        mentions: [targetJid],
        contextInfo
      }, { quoted: fkontak })
    }

    try {
      const localAudio = isGoodbye ? LOCAL_GOODBYE_AUDIO : LOCAL_WELCOME_AUDIO
      const remoteAudio = isGoodbye ? 'https://u.pone.rs/yehaores.mp3' : 'https://u.pone.rs/cznldzjp.mp3'
      const audioSource = fs.existsSync(localAudio) ? fs.readFileSync(localAudio) : { url: remoteAudio }
      await conn.sendMessage(
        m.chat,
        {
          audio: audioSource,
          mimetype: 'audio/mp4',
          fileName: isGoodbye ? 'goodbye.m4a' : 'welcome.m4a',
          ptt: true,
          contextInfo
        },
        { quoted: fkontak }
      )
    } catch (eAudio) {
      console.warn('[wc] Error enviando audio PTT:', eAudio?.message || eAudio)
    }

    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })

  } catch (error) {
    console.error('[welcome-banner] Error:', error)
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
    await conn.sendMessage(m.chat, {
      text: `❌ Ocurrió un error generando el banner:\n\n${error?.message || error}`
    }, { quoted: m })
  }
}

handler.help = ['welcome [@usuario]', 'goodbye [@usuario]']
handler.tags = ['grupos']
handler.command = ['welcome', 'bienvenida', 'banner', 'goodbye', 'bye', 'despedida']

export default handler
