import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { WAMessageStubType, generateWAMessageFromContent, prepareWAMessageMedia } from '@whiskeysockets/baileys'
import { renderWelcomeCard, renderGoodbyeCard, sanitizeCanvasName } from '../../lib/welcome-card.js'
import { limpiaNombre, nombreFeo, rememberName, nombreCacheado } from '../../lib/nombres.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const canalId = global.channelRD?.id || '120363403739366547@newsletter'
const canalName = global.channelRD?.name || 'SHADOW-BOT'
const BACKGROUND = 'https://u.pone.rs/glqjtzaj.jpg'
const LOCAL_BG = path.join(__dirname, '..', '..', 'lib', 'welcome-bg.jpg')
const LOCAL_AVATAR = path.join(__dirname, '..', '..', 'lib', 'catalogo.jpg')
const LOCAL_WELCOME_AUDIO = path.join(__dirname, '..', '..', 'lib', 'welcome.m4a')
const LOCAL_GOODBYE_AUDIO = path.join(__dirname, '..', '..', 'lib', 'goodbye.m4a')
const AUDIO_WELCOME = 'https://u.pone.rs/cznldzjp.mp3'
const AUDIO_GOODBYE = 'https://u.pone.rs/yehaores.mp3'
const CHANNEL_URL = 'https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O'

const recentWelcomeEvents = global.__recentWelcomeEvents || (global.__recentWelcomeEvents = new Map())

function extractUserId(rawUser, groupMetadata) {
  if (!rawUser) return null
  let id = ''

  if (typeof rawUser === 'object' && rawUser !== null) {
    id = rawUser.phoneNumber || rawUser.phone_number || rawUser.pn || rawUser.id || rawUser.jid || rawUser.lid || ''
  } else if (typeof rawUser === 'string') {
    const trimmed = rawUser.trim()
    if (trimmed === '[object Object]') return null
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        id = parsed.phoneNumber || parsed.phone_number || parsed.pn || parsed.id || parsed.jid || parsed.lid || trimmed
      } catch {
        id = trimmed
      }
    } else {
      id = trimmed
    }
  }

  if (!id || typeof id !== 'string') return null
  if (id === '[object Object]') return null

  if (id.endsWith('@lid')) {
    if (groupMetadata?.participants) {
      const match = groupMetadata.participants.find((p) => p.lid === id || p.id === id)
      if (match && match.id && !match.id.endsWith('@lid')) {
        id = match.id
      } else if (match && (match.phoneNumber || match.phone_number || match.pn)) {
        const num = (match.phoneNumber || match.phone_number || match.pn).replace(/\D/g, '')
        id = `${num}@s.whatsapp.net`
      }
    }
    const cachedReal = global.__shadowLidCache?.get(id)
    if (cachedReal && !cachedReal.endsWith('@lid')) {
      id = cachedReal
    }
  }

  const cleanNum = id.split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
  if (cleanNum && !id.endsWith('@lid') && !id.includes('@lid')) {
    return `${cleanNum}@s.whatsapp.net`
  }
  return id.includes('@') ? id : `${id}@s.whatsapp.net`
}

function lidCacheGet(jid) {
  const n = String(jid || '').trim()
  if (!n) return ''
  const c = global.__shadowLidCache
  if (!c) return ''
  const tries = [n, n.toLowerCase(), n.replace(/:\d+@/, '@')]
  const d = n.split('@')[0].replace(/\D/g, '')
  if (d) tries.push(`${d}@lid`)
  for (const t of tries) {
    const mapped = c.get?.(t)
    if (mapped && String(mapped).includes('@s.whatsapp.net')) return String(mapped)
  }
  return ''
}

function findPart(parts, userId) {
  if (!Array.isArray(parts) || !userId) return null
  const d = String(userId).split('@')[0].replace(/\D/g, '')
  return parts.find((x) => {
    const ids = [x?.id, x?.jid, x?.lid, x?.phoneNumber].filter(Boolean).map(String)
    return ids.some((j) => j === userId || j.split('@')[0] === String(userId).split('@')[0] || (d && j.replace(/\D/g, '') === d))
  }) || null
}

async function numeroReal(conn, userId, groupMetadata) {
  const p = findPart(groupMetadata?.participants, userId)
  const candidatos = [
    p?.phoneNumber, p?.phone_number, p?.pn,
    p?.id && String(p.id).includes('@s.whatsapp.net') ? p.id : '',
    p?.jid && String(p.jid).includes('@s.whatsapp.net') ? p.jid : '',
    lidCacheGet(userId),
    lidCacheGet(p?.lid),
    lidCacheGet(p?.id),
    String(userId).includes('@s.whatsapp.net') ? userId : ''
  ]
  for (const c of candidatos) {
    const num = String(c || '').split('@')[0].replace(/\D/g, '')
    if (num.length >= 8 && num.length <= 15 && !String(c).includes('@lid')) return num
  }
  try {
    const lid = String(userId).endsWith('@lid') ? userId : (p?.lid || '')
    if (lid && conn?.signalRepository?.lidMapping?.getPNForLID) {
      const pn = await conn.signalRepository.lidMapping.getPNForLID(lid)
      const num = String(pn || '').split('@')[0].replace(/\D/g, '')
      if (num.length >= 8) {
        const jid = String(pn).includes('@') ? pn : `${num}@s.whatsapp.net`
        try { global.__shadowLidCache?.set?.(String(lid).toLowerCase(), jid) } catch {}
        return num
      }
    }
  } catch {}
  const fromLid = await mapLidToPn(conn, userId)
  if (fromLid) return fromLid
  const p2 = findPart(groupMetadata?.participants, userId)
  const fromPartLid = await mapLidToPn(conn, p2?.lid || p2?.id)
  if (fromPartLid) return fromPartLid
  return ''
}

function digitsOf(v) {
  return String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '')
}

function isPnDigits(d) {
  return d.length >= 8 && d.length <= 15
}

async function mapLidToPn(conn, lid) {
  if (!lid) return ''
  const lidJid = String(lid).includes('@') ? String(lid).replace(/:\d+@/, '@') : `${digitsOf(lid)}@lid`
  const cached = lidCacheGet(lidJid)
  if (cached) {
    const d = digitsOf(cached)
    if (isPnDigits(d) && String(cached).includes('@s.whatsapp.net')) return d
  }
  try {
    const pn = await conn?.signalRepository?.lidMapping?.getPNForLID?.(lidJid)
    const d = digitsOf(pn)
    if (isPnDigits(d)) {
      const jid = `${d}@s.whatsapp.net`
      try { global.__shadowLidCache?.set?.(lidJid.toLowerCase(), jid) } catch {}
      return d
    }
  } catch {}
  try {
    const lidNum = digitsOf(lidJid)
    if (lidNum && conn?.authState?.keys?.get) {
      const stored = await conn.authState.keys.get('lid-mapping', [`${lidNum}_reverse`, lidNum])
      const pnUser = stored?.[`${lidNum}_reverse`] || stored?.[lidNum]
      const d = digitsOf(pnUser)
      if (isPnDigits(d)) {
        const jid = `${d}@s.whatsapp.net`
        try { global.__shadowLidCache?.set?.(lidJid.toLowerCase(), jid) } catch {}
        return d
      }
    }
  } catch {}
  try {
    const res = await conn?.onWhatsApp?.(lidJid)
    const hit = Array.isArray(res) ? res[0] : res
    const jid = hit?.jid || hit?.pn || hit?.phoneNumber
    const d = digitsOf(jid)
    if (isPnDigits(d) && String(jid).includes('@s.whatsapp.net')) {
      try { global.__shadowLidCache?.set?.(lidJid.toLowerCase(), `${d}@s.whatsapp.net`) } catch {}
      return d
    }
  } catch {}
  return ''
}

async function nombreVisible(conn, userId, groupMetadata, extra = '') {
  const parts = groupMetadata?.participants || []
  const d = String(userId || '').split('@')[0].replace(/\D/g, '')
  const p = parts.find((x) => {
    const ids = [x?.id, x?.jid, x?.lid, x?.phoneNumber].filter(Boolean).map(String)
    return ids.some((j) => j === userId || j.split('@')[0] === String(userId).split('@')[0] || (d && j.replace(/\D/g, '') === d))
  })
  const candidatos = [
    extra,
    nombreCacheado(userId),
    p?.name, p?.notify, p?.verifiedName, p?.pushName,
    global.db?.data?.users?.[userId]?.name,
    d && global.db?.data?.users?.[`${d}@s.whatsapp.net`]?.name,
    d && global.db?.data?.users?.[`${d}@lid`]?.name
  ]
  if (conn) {
    const jids = [userId, p?.id, p?.jid, p?.lid, d && `${d}@s.whatsapp.net`, d && `${d}@lid`].filter(Boolean)
    for (const j of jids) {
      candidatos.push(nombreCacheado(j))
      try { candidatos.push(await conn.getName(j)) } catch {}
      if (conn.chats?.[j]?.name) candidatos.push(conn.chats[j].name)
      if (conn.chats?.[j]?.notify) candidatos.push(conn.chats[j].notify)
      if (conn.contacts?.[j]?.name) candidatos.push(conn.contacts[j].name)
      if (conn.contacts?.[j]?.notify) candidatos.push(conn.contacts[j].notify)
    }
  }
  for (const c of candidatos) {
    const limpio = limpiaNombre(c)
    if (limpio && !nombreFeo(limpio)) {
      rememberName(userId, limpio)
      return limpio
    }
  }
  const ultimo = limpiaNombre(extra) || limpiaNombre(p?.notify) || limpiaNombre(p?.name)
  if (ultimo && !nombreFeo(ultimo)) return ultimo

  const num = await numeroReal(conn, userId, groupMetadata)
  if (num) return `+${num}`
  const extraSafe = sanitizeCanvasName(limpiaNombre(extra) || extra, '')
  if (extraSafe) return extraSafe
  if (String(userId).endsWith('@lid')) return 'Nuevo miembro'
  const dOnly = digitsOf(userId)
  if (isPnDigits(dOnly) && String(userId).includes('@s.whatsapp.net')) return `+${dOnly}`
  return 'Nuevo miembro'
}

export async function generarBienvenida({ conn, userId, groupMetadata, chat, displayName }) {
  let username = displayName || await nombreVisible(conn, userId, groupMetadata)
  username = sanitizeCanvasName(username, '')
  if (!username) {
    const num = await numeroReal(conn, userId, groupMetadata)
    username = num ? `+${num}` : 'Nuevo miembro'
  }
  const groupName = groupMetadata?.subject || 'el Grupo'

  let profileUrl = null
  try {
    profileUrl = await conn.profilePictureUrl(userId, 'image')
  } catch (e) {
    profileUrl = fs.existsSync(LOCAL_AVATAR) ? LOCAL_AVATAR : null
  }

  let groupUrl = null
  try {
    groupUrl = await conn.profilePictureUrl(groupMetadata?.id, 'image')
  } catch {}

  const participantsCount = groupMetadata?.participants?.length || 0
  const groupSize = participantsCount + 1

  let imageSource
  try {
    imageSource = await renderWelcomeCard({
      backgroundUrl: BACKGROUND,
      groupUrl,
      artUrl: BACKGROUND,
      avatarUrl: profileUrl,
      title: 'Bienvenido',
      username,
      groupName,
      footerLine: `#${groupSize}`
    })
  } catch (err) {
    console.error('[WELCOME] Falló el render de tarjeta, usando fondo de respaldo:', err.message)
    imageSource = fs.existsSync(LOCAL_BG) ? fs.readFileSync(LOCAL_BG) : { url: BACKGROUND }
  }

  const fecha = new Date().toLocaleDateString('es-ES', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long', year: 'numeric' })
  const desc = groupMetadata?.desc?.toString() || 'Sin descripción'
  const defaultWelcome = '¡Bienvenido/a a las sombras! Que tu estancia sea legendaria.'

  const hasCustomWelcome = !!(chat?.sWelcome?.trim() || chat?.sBienvenida?.trim())
  const rawWelcome = hasCustomWelcome ? (chat.sWelcome || chat.sBienvenida) : defaultWelcome

  const mensaje = rawWelcome
    .replace(/@{usuario}/gi, `${username}`)
    .replace(/{usuario}/gi, `${username}`)
    .replace(/{user}/gi, `${username}`)
    .replace(/{grupo}/gi, `*${groupName}*`)
    .replace(/{group}/gi, `*${groupName}*`)
    .replace(/{desc}/gi, `${desc}`)
    .replace(/{miembros}/gi, `${groupSize}`)
    .replace(/{fecha}/gi, `${fecha}`)

  let caption
  if (hasCustomWelcome) {
    caption = mensaje
  } else {
    const formattedMensaje = mensaje.split('\n').join('\n> ')
    caption = `> ── ⚔️ *SHADOW GARDEN* ⚔️ ──
> ​
> 🗡️ *UN NUEVO CONTRATISTA DESPIERTA*
> ​
> ◈ 👤 *Recluta:* ${username}
> ◈ 🏰 *Sector:* *${groupName}*
> ◈ 👥 *Fuerza total:* ${groupSize} unidades reunidas
> ◈ 📜 *Mensaje:* ${formattedMensaje}
> ◈ ⏳ *Registro:* ${fecha}
> ​
> ⛓️ _« I am atomic... The eminence in shadow. »_`
  }

  return { imageSource, caption, mentions: [userId], hasCustom: hasCustomWelcome }
}

export async function generarDespedida({ conn, userId, groupMetadata, chat, displayName }) {
  let username = displayName || await nombreVisible(conn, userId, groupMetadata)
  username = sanitizeCanvasName(username, '')
  if (!username) {
    const num = await numeroReal(conn, userId, groupMetadata)
    username = num ? `+${num}` : 'Miembro'
  }
  const groupName = groupMetadata?.subject || 'el Grupo'

  let profileUrl = null
  try {
    profileUrl = await conn.profilePictureUrl(userId, 'image')
  } catch (e) {
    profileUrl = fs.existsSync(LOCAL_AVATAR) ? LOCAL_AVATAR : null
  }

  let groupUrl = null
  try {
    groupUrl = await conn.profilePictureUrl(groupMetadata?.id, 'image')
  } catch {}

  const participantsCount = groupMetadata?.participants?.length || 1
  const groupSize = Math.max(participantsCount - 1, 0)

  let imageSource
  try {
    imageSource = await renderGoodbyeCard({
      backgroundUrl: BACKGROUND,
      groupUrl,
      artUrl: BACKGROUND,
      avatarUrl: profileUrl,
      title: 'Adiós',
      username,
      groupName,
      footerLine: `Quedan ${groupSize}`
    })
  } catch (err) {
    console.error('[WELCOME] Falló el render de tarjeta, usando fondo de respaldo:', err.message)
    imageSource = fs.existsSync(LOCAL_BG) ? fs.readFileSync(LOCAL_BG) : { url: BACKGROUND }
  }

  const fecha = new Date().toLocaleDateString('es-ES', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long', year: 'numeric' })
  const desc = groupMetadata?.desc?.toString() || 'Sin descripción'
  const defaultBye = 'Ha abandonado la orden. Que las sombras guíen su nuevo camino.'

  const hasCustomBye = !!(chat?.sBye?.trim() || chat?.sGoodbye?.trim() || chat?.sDespedida?.trim())
  const rawBye = hasCustomBye ? (chat.sBye || chat.sGoodbye || chat.sDespedida) : defaultBye

  const mensaje = rawBye
    .replace(/@{usuario}/gi, `${username}`)
    .replace(/{usuario}/gi, `${username}`)
    .replace(/{user}/gi, `${username}`)
    .replace(/{grupo}/gi, `*${groupName}*`)
    .replace(/{group}/gi, `*${groupName}*`)
    .replace(/{desc}/gi, `*${desc}*`)
    .replace(/{miembros}/gi, `${groupSize}`)
    .replace(/{fecha}/gi, `${fecha}`)

  let caption
  if (hasCustomBye) {
    caption = mensaje
  } else {
    const formattedMensaje = mensaje.split('\n').join('\n> ')
    caption = `> ── ⚔️ *SHADOW GARDEN* ⚔️ ──
> ​
> 🥀 *UNA SOMBRA SE HA DESVANECIDO*
> ​
> ◈ 👤 *Identificación:* ${username}
> ◈ 🏰 *Sector:* *${groupName}*
> ◈ 👥 *Fuerza restante:* ${groupSize} unidades
> ◈ 📜 *Mensaje:* ${formattedMensaje}
> ◈ ⏳ *Registro:* ${fecha}
> ​
> ⛓️ _« La oscuridad ha borrado todo su rastro. »_`
  }

  return { imageSource, caption, mentions: [userId], hasCustom: hasCustomBye }
}

let handler = m => m
handler.before = async function (m, { conn, participants, groupMetadata }) {
  if (!m.messageStubType || !m.isGroup) return !0

  const chat = global.db?.data?.chats?.[m.chat]
  if (chat && chat.welcome === false) return !0

  const botNum = (conn.user?.jid || conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '')
  const primaryBot = chat?.primaryBot
  if (primaryBot) {
    const primaryNum = primaryBot.split('@')[0].split(':')[0].replace(/\D/g, '')
    if (botNum && primaryNum && botNum !== primaryNum) return !1
  }

  if (!groupMetadata?.subject && m.isGroup) {
    try {
      groupMetadata = await conn.groupMetadata(m.chat).catch(() => ({}))
    } catch {}
  }

  let rawUsers = Array.isArray(m.messageStubParameters)
    ? m.messageStubParameters
    : (m.messageStubParameters ? [m.messageStubParameters] : [])

  if (!rawUsers.length) {
    const fallbackUser = m.participant || m.key?.participant || m.sender
    if (fallbackUser && fallbackUser !== m.chat) {
      rawUsers = [fallbackUser]
    }
  }

  if (!rawUsers.length) return !0

  const rawStub = m.messageStubType
  const stubNum = Number(rawStub)
  const stubName = typeof rawStub === 'string' ? rawStub : (WAMessageStubType[rawStub] || '')

  const isAdd = (
    stubNum === 27 ||
    stubNum === 31 ||
    stubNum === 71 ||
    stubName === 'GROUP_PARTICIPANT_ADD' ||
    stubName === 'GROUP_PARTICIPANT_INVITE' ||
    stubName === 'GROUP_PARTICIPANT_ADD_REQUEST_JOIN'
  )

  const isRemove = (
    stubNum === 28 ||
    stubNum === 32 ||
    stubName === 'GROUP_PARTICIPANT_REMOVE' ||
    stubName === 'GROUP_PARTICIPANT_LEAVE'
  )

  if (!isAdd && !isRemove) return !0

  const now = Date.now()
  if (recentWelcomeEvents.size > 200) {
    for (const [key, timestamp] of recentWelcomeEvents.entries()) {
      if (now - timestamp > 45000) recentWelcomeEvents.delete(key)
    }
  }

  try {
    groupMetadata = await conn.groupMetadata(m.chat).catch(() => groupMetadata)
  } catch {}

  for (const rawUser of rawUsers) {
    let userId = extractUserId(rawUser, groupMetadata)
    if (!userId) continue
    if (String(userId).endsWith('@lid')) {
      const mapped = await mapLidToPn(conn, userId)
      if (mapped) userId = `${mapped}@s.whatsapp.net`
    }

    const userNum = userId.split('@')[0].split(':')[0].replace(/\D/g, '')
    if (botNum && userNum && botNum === userNum) {
      console.log(`[WELCOME] Ignorando evento para el propio bot (${userId})`)
      continue
    }

    const actionKey = isAdd ? 'add' : 'remove'
    const dedupeKey = `${m.chat}:${userId}:${actionKey}`
    const lastTimestamp = recentWelcomeEvents.get(dedupeKey)
    if (lastTimestamp && (now - lastTimestamp) < 15000) {
      console.log(`[WELCOME] Ignorando evento duplicado (${actionKey}) para ${userId} en ${m.chat}`)
      continue
    }
    recentWelcomeEvents.set(dedupeKey, now)

    console.log(`[WELCOME] Evento ${actionKey} stub=${m.messageStubType} en ${m.chat} para ${userId}`)

    const activeCanalId = global.channelRD?.id || global.idcanal || canalId
    const activeCanalName = global.channelRD?.name || global.botname || canalName

    const contextInfo = {
      mentionedJid: [userId],
      isForwarded: true,
      forwardingScore: 1,
      forwardedNewsletterMessageInfo: {
        newsletterJid: activeCanalId,
        serverMessageId: 100,
        newsletterName: activeCanalName
      }
    }

    const rawBotName = global.botname || global.author || 'Shadow-BOT-MD'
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
            title: isAdd ? '⚔️ BIENVENIDO A SHADOW GARDEN ⚔️' : '🥀 DESPEDIDA DE SHADOW GARDEN 🥀',
            description: isAdd ? 'Recluta de la Orden de las Sombras' : 'Una sombra ha abandonado el grupo navideño',
            currencyCode: 'USD',
            priceAmount1000: '0',
            retailerId: 'ShadowGarden',
            productImageCount: 1
          },
          businessOwnerJid: ownerJid
        }
      }
    }

    const sendWelcomeMessage = async ({ imageSource, caption, mentions, isAddAction }) => {
      const mediaImg = Buffer.isBuffer(imageSource)
        ? imageSource
        : (fs.existsSync(LOCAL_BG) ? fs.readFileSync(LOCAL_BG) : null)
      const pref = (Array.isArray(global.prefix) ? global.prefix[0] : global.prefix) || '.'
      const bodyText = isAddAction
        ? 'Bienvenido/a nuevo usuario al reino de las sombras'
        : 'Hasta pronto del reino de las sombras'
      const canal = global.channelRD?.url || CHANNEL_URL
      const sections = [{
        title: 'Sugerencia',
        rows: [{
          header: '✨ Menú',
          title: `${pref}menu`,
          description: 'Ver comandos del bot',
          id: `${pref}menu`
        }]
      }]

      try {
        let imgMsg = null
        if (mediaImg) {
          const media = await prepareWAMessageMedia(
            { image: mediaImg },
            { upload: conn.waUploadToServer }
          )
          imgMsg = media?.imageMessage
        }
        const content = {
          interactiveMessage: {
            header: {
              title: isAddAction ? 'Reino de las Sombras' : 'Despedida',
              subtitle: 'Shadow Garden',
              hasMediaAttachment: Boolean(imgMsg),
              ...(imgMsg ? { imageMessage: imgMsg } : {})
            },
            body: { text: bodyText },
            footer: { text: '🎄 Shadow-BOT-MD • Navidad' },
            nativeFlowMessage: {
              buttons: [
                {
                  name: 'single_select',
                  buttonParamsJson: JSON.stringify({
                    title: '⁤',
                    sections,
                    icon: 'DEFAULT'
                  })
                },
                {
                  name: 'cta_url',
                  buttonParamsJson: JSON.stringify({
                    display_text: 'Canal',
                    url: canal,
                    merchant_url: canal,
                    icon: 'PROMOTION'
                  })
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: `${pref}menu`,
                    id: `${pref}menu`,
                    icon: 'DOCUMENT'
                  })
                }
              ]
            },
            contextInfo: {
              mentionedJid: mentions || [userId]
            }
          }
        }
        const msg = generateWAMessageFromContent(m.chat, content, { userJid: conn.user?.id })
        await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id })
        return
      } catch (e) {
        console.warn('[WELCOME] Falló interactive, imagen simple:', e?.message || e)
      }

      try {
        await conn.sendMessage(m.chat, {
          image: mediaImg || { url: BACKGROUND },
          caption: bodyText,
          mentions: mentions || [userId]
        })
      } catch {
        await conn.sendMessage(m.chat, { text: bodyText, mentions: mentions || [userId] })
      }
    }

    const sendWelcomeAudio = async (isAddAction) => {
      const localPath = isAddAction ? LOCAL_WELCOME_AUDIO : LOCAL_GOODBYE_AUDIO
      const remoteUrl = isAddAction ? AUDIO_WELCOME : AUDIO_GOODBYE
      const audioSource = fs.existsSync(localPath) ? fs.readFileSync(localPath) : { url: remoteUrl }
      const fileName = isAddAction ? 'welcome.m4a' : 'goodbye.m4a'

      try {
        await conn.sendMessage(
          m.chat,
          {
            audio: audioSource,
            mimetype: 'audio/mp4',
            fileName,
            ptt: true,
            contextInfo
          },
          { quoted: fkontak }
        )
        console.log(`[WELCOME] Audio PTT (${isAddAction ? 'bienvenida' : 'despedida'}) enviado con éxito a ${m.chat}`)
      } catch (errAudio) {
        console.warn(`[WELCOME] Error enviando audio PTT de ${isAddAction ? 'bienvenida' : 'despedida'}:`, errAudio?.message || errAudio)
        try {
          await conn.sendMessage(
            m.chat,
            {
              audio: { url: remoteUrl },
              mimetype: 'audio/mp4',
              fileName,
              ptt: true,
              contextInfo
            },
            { quoted: fkontak }
          )
        } catch {}
      }
    }

    const nameCache = global.__shadowNameCache || (global.__shadowNameCache = new Map())
    const dUser = userId.split('@')[0].replace(/\D/g, '')
    const cachedName = nameCache.get(userId) || (dUser && nameCache.get(dUser)) || ''
    const extraName = cachedName || m.pushName || m.verifiedBizName || ''
    let displayName = await nombreVisible(conn, userId, groupMetadata, extraName)
    displayName = sanitizeCanvasName(displayName, '')
    if (!displayName) {
      const num = await numeroReal(conn, userId, groupMetadata)
      displayName = num ? `+${num}` : (String(userId).endsWith('@lid') ? 'Nuevo miembro' : `+${dUser || ''}`)
      displayName = sanitizeCanvasName(displayName, 'Nuevo miembro')
    }
    if (displayName && !nombreFeo(displayName)) {
      rememberName(userId, displayName)
      nameCache.set(userId, displayName)
      if (dUser) nameCache.set(dUser, displayName)
    }

    if (isAdd) {
      try {
        const { imageSource, caption, mentions } = await generarBienvenida({ conn, userId, groupMetadata, chat, displayName })
        await sendWelcomeMessage({ imageSource, caption, mentions, isAddAction: true })
        console.log('[WELCOME] Bienvenida enviada con éxito a', userId)
        await sendWelcomeAudio(true)
      } catch (err) {
        console.error('[WELCOME PLUGIN] Error enviando bienvenida:', err)
      }
    } else if (isRemove) {
      try {
        const { imageSource, caption, mentions } = await generarDespedida({ conn, userId, groupMetadata, chat, displayName })
        await sendWelcomeMessage({ imageSource, caption, mentions, isAddAction: false })
        console.log('[WELCOME] Despedida enviada con éxito a', userId)
        await sendWelcomeAudio(false)
      } catch (err) {
        console.error('[WELCOME PLUGIN] Error enviando despedida:', err)
      }
    }
  }

  return !0
}

export default handler
