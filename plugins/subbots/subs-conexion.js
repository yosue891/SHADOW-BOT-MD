import { makeCacheableSignalKeyStore, fetchLatestBaileysVersion, generateWAMessageFromContent, prepareWAMessageMedia, Browsers } from '@whiskeysockets/baileys'
import { getViewOnceMessage } from '../../lib/viewonce-cache.js'
import { parsePhoneNumber } from 'awesome-phonenumber'
import qrcode from 'qrcode'
import NodeCache from 'node-cache'
import fs from 'fs'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import pino from 'pino'
import chalk from 'chalk'
import { makeWASocket } from '../../lib/simple.js'
import { createKV, useSQLiteAuthState, clearSQLiteSession } from '../../lib/sqlite-db.js'
import { peekGroup } from '../../lib/group-cache.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PAIRING_CODE_TTL_MS = 45000
const QR_TTL_MS = 45000

const dbSubbots = createKV('subbots')

const BANNER_URL = 'https://files.catbox.moe/owpjte.jpg'

const rtx = `❐ *_Vincula via codigo qr_*
✩ Escanea este QR para ser *Sub-Bot* temporal.
✦ Pasos:
1 » Toca ⋮ arriba a la derecha
2 » Ve a *Dispositivos vinculados*
3 » Escanea el QR

✧ Este código expira en *45s*!`

const rtx2 = `❐ *_Vincula via código de 8 digitos_*
✩ Usa este código para ser *Sub-Bot* temporal.
✦ Pasos:
1 » Toca ⋮ arriba a la derecha
2 » Ve a *Dispositivos vinculados*
3 » Vincular con el *número de teléfono*
4 » Escribe el *código*`

function resolveExistingModule(...relativePaths) {
  for (const relativePath of relativePaths) {
    const fullPath = path.resolve(__dirname, relativePath)
    if (fs.existsSync(fullPath)) return pathToFileURL(fullPath).href
  }
  return null
}

function getNoopHandlerModule() {
  return {
    handler: async () => {}
  }
}

async function loadHandlerModule(cacheBust = false) {
  const handlerUrl = resolveExistingModule(
    '../../src/handler.js'
  )

  if (!handlerUrl) {
    console.warn('[SUB-BOT] No se encontró handler.js; se conectará solo con connection.update/creds.update.')
    return getNoopHandlerModule()
  }

  try {
    const url = cacheBust ? `${handlerUrl}?update=${Date.now()}` : handlerUrl
    const handlerModule = await import(url)
    if (typeof handlerModule?.handler === 'function') return handlerModule
  } catch (e) {
    console.error('[SUB-BOT] No se pudo cargar handler.js:', e)
  }

  return getNoopHandlerModule()
}

const MichiJBOptions = {}
if (!(global.conns instanceof Array)) global.conns = []

export function isActiveConnection(sock) {
  return Boolean(sock?.user && sock.ws && !sock.ws.isClosed && (sock.ws.isOpen || sock.ws.socket?.readyState === 1 || sock.ws.readyState === 1))
}

function cleanStaleConns() {
  if (!Array.isArray(global.conns)) return
  for (let i = global.conns.length - 1; i >= 0; i--) {
    const sock = global.conns[i]
    if (!sock || (!sock.user && (!sock.ws || sock.ws.isClosed || (sock.ws.socket ? sock.ws.socket.readyState === 3 : sock.ws.readyState === 3)))) {
      try { sock?.ev?.removeAllListeners() } catch {}
      try { sock?.ws?.close() } catch {}
      global.conns.splice(i, 1)
    }
  }
}

function isSubBotConnected(jid) {
  if (!jid) return false
  const user = jid.split('@')[0]
  return global.conns.some(sock => sock?.user?.jid && sock.user.jid.split('@')[0] === user)
}

function normalizePhoneNumber(value) {
  return String(value || '').replace(/\D/g, '')
}

function extractPhone(jid = '') {
  return String(jid || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '')
}

function isValidRealPhone(digits) {
  const clean = normalizePhoneNumber(digits)
  if (clean.length < 7 || clean.length > 15) return false
  try {
    const parsed = parsePhoneNumber(`+${clean}`)
    return Boolean(parsed?.isValid?.() ?? parsed?.isPossible?.())
  } catch {
    return clean.length >= 8 && clean.length <= 15
  }
}

function resolveAnyLidToJid(jid, participants = []) {
  if (!jid || !participants.length) return jid
  const lidNumber = extractPhone(jid)
  const lidFormat = `${lidNumber}@lid`
  for (const p of participants) {
    const pLid = p.lid || (p.id?.endsWith('@lid') ? p.id : '')
    const pLidNum = extractPhone(pLid)
    if (!pLidNum || (pLid !== lidFormat && pLid !== jid && pLidNum !== lidNumber)) continue
    const pnCandidates = [p.phoneNumber, p.pn, p.jid, p.id].filter(Boolean)
    for (const cand of pnCandidates) {
      const clean = String(cand).trim().replace(/:\d+@/, '@')
      if (clean.endsWith('@s.whatsapp.net') && isValidRealPhone(extractPhone(clean))) return clean
    }
  }
  return jid
}

const _lidCache = global.__shadowLidCache || (global.__shadowLidCache = new Map())

async function resolveSenderToPhone(sender, m, conn) {
  const directCandidates = [
    sender,
    m?.sender,
    m?.key?.participant,
    m?.key?.participantAlt,
    !m?.isGroup ? m?.key?.remoteJid : null,
    !m?.isGroup ? m?.key?.remoteJidAlt : null,
    m?.participant,
    m?.participantAlt
  ].filter(Boolean)

  let lidCandidate = ''
  for (const cand of directCandidates) {
    const clean = String(cand).trim().replace(/:\d+@/, '@')
    if (clean.endsWith('@s.whatsapp.net')) {
      const digits = extractPhone(clean)
      if (isValidRealPhone(digits)) return digits
    } else if (!lidCandidate && clean.endsWith('@lid')) {
      lidCandidate = clean.toLowerCase()
    }
  }

  const targetLid = lidCandidate || (sender?.endsWith('@lid') ? sender.trim().replace(/:\d+@/, '@').toLowerCase() : '')
  if (!targetLid) return ''

  const cached = _lidCache.get(targetLid)
  if (cached && cached.endsWith('@s.whatsapp.net')) {
    const digits = extractPhone(cached)
    if (isValidRealPhone(digits)) return digits
  }

  try {
    const repo = conn?.signalRepository || conn?.repository
    if (repo?.lidMapping?.getPNForLID) {
      const pn = await repo.lidMapping.getPNForLID(targetLid)
      if (pn) {
        const cleanPn = String(pn).trim().replace(/:\d+@/, '@')
        const digits = extractPhone(cleanPn)
        if (cleanPn.endsWith('@s.whatsapp.net') && isValidRealPhone(digits)) {
          _lidCache.set(targetLid, cleanPn)
          return digits
        }
      }
    }
  } catch {}

  try {
    const lidNum = extractPhone(targetLid)
    if (lidNum && conn?.authState?.keys?.get) {
      const stored = await conn.authState.keys.get('lid-mapping', [`${lidNum}_reverse`])
      const pnUser = stored?.[`${lidNum}_reverse`]
      if (pnUser && isValidRealPhone(pnUser)) {
        const cleanPn = `${normalizePhoneNumber(pnUser)}@s.whatsapp.net`
        _lidCache.set(targetLid, cleanPn)
        return normalizePhoneNumber(pnUser)
      }
    }
  } catch {}

  const chatJid = m?.chat || m?.key?.remoteJid
  if (chatJid && chatJid.endsWith('@g.us')) {
    try {
      const storedMeta = conn?.chats?.[chatJid]?.metadata
      const metadata = storedMeta?.participants?.length ? storedMeta : await conn.groupMetadata(chatJid).catch(() => null)
      if (metadata?.participants) {
        const resolved = resolveAnyLidToJid(targetLid, metadata.participants)
        if (resolved && resolved !== targetLid && resolved.endsWith('@s.whatsapp.net')) {
          _lidCache.set(targetLid, resolved)
          return extractPhone(resolved)
        }
      }
    } catch {}
  }

  try {
    if (conn?.store?.contacts) {
      for (const [pnJid, contact] of Object.entries(conn.store.contacts)) {
        if (contact.lid === targetLid || contact.id === targetLid) {
          const clean = String(pnJid).trim().replace(/:\d+@/, '@')
          const digits = extractPhone(clean)
          if (clean.endsWith('@s.whatsapp.net') && isValidRealPhone(digits)) {
            _lidCache.set(targetLid, clean)
            return digits
          }
        }
      }
    }
  } catch {}

  return ''
}

function getPairingPhoneNumber(m, args, fallbackJid) {
  const explicitArg = (args || []).find(arg => {
    const value = String(arg || '').trim()
    if (/^(--code|code)$/i.test(value)) return false
    return normalizePhoneNumber(value).length >= 8
  })

  const explicitNumber = normalizePhoneNumber(explicitArg)
  if (explicitNumber) return explicitNumber

  let number =
    extractPhone(fallbackJid) ||
    extractPhone(m?.sender) ||
    extractPhone(m?.key?.participant) ||
    extractPhone(m?.participant)

  return number
}

async function sendPairingInteractiveImage(conn, chatId, { bodyText, code, imageUrl }, quoted) {
  let imageMessageHeader = {}

  try {
    const media = await prepareWAMessageMedia(
      { image: { url: imageUrl } },
      { upload: conn.waUploadToServer }
    )
    if (media?.imageMessage) {
      imageMessageHeader = {
        header: {
          hasMediaAttachment: true,
          imageMessage: media.imageMessage
        }
      }
    }
  } catch (e) {
    console.error('No se pudo cargar la imagen para el encabezado:', e)
  }

  const buttons = [
    {
      name: 'cta_copy',
      buttonParamsJson: JSON.stringify({
        display_text: 'Copiar Code',
        copy_code: String(code || '').replace(/[^A-Za-z0-9]/g, ''),
        has_multiple_buttons: true
      })
    }
  ]

  const params = {
    bottom_sheet: {
      in_thread_buttons_limit: 1,
      divider_indices: [1],
      list_title: 'Opciones',
      button_title: 'Abrir'
    },
    tap_target_configuration: {
      title: 'Código Sub-Bot',
      description: 'Vincular Sub-Bot',
      canonical_url: 'https://whatsapp.com',
      domain: 'whatsapp.com',
      button_index: 0
    }
  }

  const interactiveMessage = {
    ...imageMessageHeader,
    body: {
      text: bodyText || ' '
    },
    nativeFlowMessage: {
      messageVersion: 1,
      messageParamsJson: JSON.stringify(params),
      buttons
    }
  }

  const content = {
    viewOnceMessage: {
      message: {
        interactiveMessage
      }
    }
  }

  const userJid = conn?.user?.id || conn?.user?.jid
  const msg = generateWAMessageFromContent(chatId, content, { userJid, quoted })
  await conn.relayMessage(chatId, msg.message, { messageId: msg.key.id })
  return msg
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
  const isEnabled = dbSubbots.get('setting_jadibotmd')
  if (isEnabled === false) return m.reply(`ꕥ El Comando *${command}* está desactivado temporalmente.`)

  const now = Date.now()
  const isCodeCommand = command === 'code'
  const cooldownMs = isCodeCommand ? 60000 : 120000

  const userKey = `user_${m.sender}`
  const userData = dbSubbots.get(userKey) || {}
  const lastUse = isCodeCommand ? (userData.lastCodeRequest || 0) : (userData.Subs || 0)
  const remaining = cooldownMs - (now - lastUse)

  if (remaining > 0) {
    const retryMsg = isCodeCommand
      ? `Debes esperar ${msToTime(remaining)} para volver a usar *${usedPrefix}code*.`
      : `Debes esperar ${msToTime(remaining)} para volver a vincular un *Sub-Bot.*`
    return conn.reply(m.chat, retryMsg, m)
  }

  cleanStaleConns()
  const maxSubBots = Number(process.env.MAX_SUBBOTS || global.maxSubBots || 20)
  const socklimit = global.conns.filter(isActiveConnection).length
  if (socklimit >= maxSubBots) return m.reply(`ꕥ No se han encontrado espacios para *Sockets* disponibles (${socklimit}/${maxSubBots}).`)

  const mentionedJid = m.mentionedJid || []
  const who = mentionedJid[0] || m.sender
  const explicitArg = args.find(a => !/^(--code|code)$/i.test(String(a || '').trim()) && isValidRealPhone(a))
  let pairingNumber = explicitArg ? normalizePhoneNumber(explicitArg) : await resolveSenderToPhone(who, m, conn)

  if (!pairingNumber && isCodeCommand) {
    return conn.reply(m.chat, `ꕥ No pude detectar tu número real automáticamente.\n\nUsa el comando así:\n*${usedPrefix}code <tu número>*\n\nEjemplo: *${usedPrefix}code 573001234567*`, m)
  }
  const id = pairingNumber || extractPhone(who)
  const jadiDir = global.jadi || 'Sessions/SubBot'
  const pathMichiJadiBot = path.join(jadiDir, id)

  if (!fs.existsSync(pathMichiJadiBot)) fs.mkdirSync(pathMichiJadiBot, { recursive: true })

  if (isCodeCommand) userData.lastCodeRequest = now
  else userData.Subs = now

  dbSubbots.put(userKey, userData)

  await MichiJadiBot({
    pathMichiJadiBot,
    m,
    conn,
    args: [...args],
    usedPrefix,
    command,
    pairingPhoneNumber: pairingNumber,
    fromCommand: true
  })
}

handler.help = ['qr', 'code']
handler.tags = ['socket']
handler.command = ['qr', 'code']
export default handler

export async function MichiJadiBot(options) {
  let { pathMichiJadiBot, m, conn, args, usedPrefix, command, pairingPhoneNumber, fromWeb = false, callbacks = null } = options
  args = Array.isArray(args) ? args : []
  let webCancelled = false
  const startedAt = Date.now()
  let webPairingRetries = 0

  if (command === 'code') {
    command = 'qr'
    args.unshift('code')
  }

  const mcodeArg = (args[0] && /^(--code|code)$/.test(args[0].trim())) || (args[1] && /^(--code|code)$/.test(args[1].trim()))
  const mcode = options.command === 'code' || mcodeArg
  let txtCode, txtQR

  if (mcodeArg) {
    if (args[0]) args[0] = args[0].replace(/^--code$|^code$/, '').trim()
    if (args[1]) args[1] = args[1].replace(/^--code$|^code$/, '').trim()
    if (args[0] === '') args[0] = undefined
  }

  const resolvedSessionPath = path.resolve(pathMichiJadiBot)
  if (options.fromCommand && Array.isArray(global.conns)) {
    for (let i = global.conns.length - 1; i >= 0; i--) {
      const existing = global.conns[i]
      if (existing?._sessionPath === resolvedSessionPath) {
        existing._webCancelled = true
        try { existing.ev.removeAllListeners() } catch {}
        try { existing.end?.(new Error('Replaced')); existing.ws?.close() } catch {}
        global.conns.splice(i, 1)
      }
    }
  }

  if (options.fromCommand && (mcode || fromWeb)) {
    let savedConfigJson = null
    const cfgFile = path.join(pathMichiJadiBot, 'config.json')
    try { if (fs.existsSync(cfgFile)) savedConfigJson = fs.readFileSync(cfgFile, 'utf8') } catch {}
    clearSQLiteSession(pathMichiJadiBot)
    try { fs.rmSync(pathMichiJadiBot, { recursive: true, force: true }) } catch {}
    if (savedConfigJson) {
      try {
        fs.mkdirSync(pathMichiJadiBot, { recursive: true })
        fs.writeFileSync(cfgFile, savedConfigJson)
      } catch {}
    }
  }

  const pathCreds = path.join(pathMichiJadiBot, 'creds.json')
  if (!fs.existsSync(pathMichiJadiBot)) fs.mkdirSync(pathMichiJadiBot, { recursive: true })

  try {
    if (!mcode && args[0] !== undefined) {
      fs.writeFileSync(pathCreds, JSON.stringify(JSON.parse(Buffer.from(args[0], 'base64').toString('utf-8')), null, '\t'))
    }
  } catch {
    if (m?.chat && conn?.reply) conn.reply(m.chat, `ꕥ Use correctamente el comando » ${usedPrefix + command}`, m)
    return
  }

  let version = global.__baileysVersion
  if (!version) {
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))
      ])
      version = latest?.version
      if (version) global.__baileysVersion = version
    } catch {}
  }
  const msgRetryCounterCache = new NodeCache({ stdTTL: 3600, checkperiod: 120, useClones: false })
  let { state, saveCreds } = await useSQLiteAuthState(pathMichiJadiBot)
  const connectionOptions = {
    logger: pino({ level: 'fatal' }),
    printQRInTerminal: false,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })) },
    msgRetryCounterCache,
    browser: (mcode || !state.creds.registered)
      ? (typeof Browsers?.ubuntu === 'function' ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4'])
      : (typeof Browsers?.android === 'function' ? Browsers.android('13') : ['Ubuntu', 'Chrome', '22.04.4']),
    ...(version ? { version } : {}),
    generateHighQualityLinkPreview: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    shouldIgnoreJid: jid => jid === 'status@broadcast' || jid?.endsWith('@newsletter'),
    defaultQueryTimeoutMs: 60000,
    cachedGroupMetadata: async jid => peekGroup(sock, jid)?.data,
    getMessage: async key => getViewOnceMessage(key) || sock?.chats?.[key.remoteJid]?.messages?.[key.id]?.message,
    keepAliveIntervalMs: 30000
  }

  let sock = makeWASocket(connectionOptions)
  sock.isInit = false
  sock.isPairingRequested = false
  let isInit = true

  let pairingSent = false
  async function sendPairingCode() {
    if (!mcode || sock.user || state.creds.registered || pairingSent || sock.isPairingRequested) return false
    sock.isPairingRequested = true
    pairingSent = true
    try {
      const phoneNumber =
        (pairingPhoneNumber && normalizePhoneNumber(pairingPhoneNumber).length >= 8 ? normalizePhoneNumber(pairingPhoneNumber) : '') ||
        (await resolveSenderToPhone(m?.sender, m, conn)) ||
        (await resolveSenderToPhone(m?.key?.participant, m, conn)) ||
        (await resolveSenderToPhone(m?.participant, m, conn))
      if (!phoneNumber) throw new Error('No se pudo detectar el número del usuario para generar el código.')
      if (!isValidRealPhone(phoneNumber)) throw new Error('Número inválido (parece LID). Usa: ' + (usedPrefix || '.') + 'code 58412XXXXXXX')

      for (let w = 0; w < 20 && !(sock.ws?.isOpen || sock.ws?.socket?.readyState === 1 || sock.ws?.readyState === 1); w++) await new Promise(r => setTimeout(r, 250))
      await new Promise(r => setTimeout(r, 800))
      const secret = await sock.requestPairingCode(String(phoneNumber).replace(/\D/g, ''))
      const formattedSecret = secret.match(/.{1,4}/g)?.join('-') || secret

      const bodyText = `${rtx2}

✧ Número solicitado: +${phoneNumber}
✧ Código: *${formattedSecret}*

> Toca el botón de abajo para copiar tu código de vinculación.`

      if (m?.chat && conn?.relayMessage) {
        txtCode = await sendPairingInteractiveImage(conn, m.chat, {
          bodyText,
          code: secret,
          imageUrl: BANNER_URL
        }, m)
        if (txtCode?.key) setTimeout(() => conn.sendMessage(m.chat, { delete: txtCode.key }).catch(() => {}), PAIRING_CODE_TTL_MS)
      }

      if (typeof callbacks?.onPairingCode === 'function') {
        callbacks.onPairingCode({
          code: secret,
          formatted: formattedSecret,
          phone: phoneNumber,
          expiresInMs: 60000
        })
      }

      console.log(`[PAIRING-CODE] ${phoneNumber}:${secret}`)
      return true
    } catch (e) {
      console.error('Error generando pairing code:', e)
      sock.isPairingRequested = false
      pairingSent = false
      if (typeof callbacks?.onError === 'function') {
        callbacks.onError(e?.message || 'No fue posible generar el código en este momento.')
      }
      await m?.reply?.('⚠︎ No fue posible generar el código en este momento. Intenta nuevamente.')
      return false
    }
  }

  async function connectionUpdate(update) {
    if (this !== sock) return
    const { connection, lastDisconnect, isNewLogin, qr } = update
    if (isNewLogin) sock.isInit = false

    if (qr && mcode && !state.creds.registered) {
      await sendPairingCode()
      return
    }

    if (qr && !mcode) {
      if (typeof callbacks?.onQr === 'function') {
        try {
          const dataUrl = await qrcode.toDataURL(qr, { width: 320, margin: 2 })
          callbacks.onQr({ qr, dataUrl, expiresInMs: QR_TTL_MS })
        } catch (e) {
          callbacks.onError?.(e?.message || 'No se pudo generar el código QR.')
        }
      }
      if (!m?.chat || !conn?.sendMessage) return
      txtQR = await conn.sendMessage(m.chat, { image: await qrcode.toBuffer(qr, { scale: 8 }), caption: rtx.trim() }, { quoted: m })
      if (txtQR?.key) setTimeout(() => conn.sendMessage(m.chat, { delete: txtQR.key }).catch(() => {}), QR_TTL_MS)
      return
    }

    const reason = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.output?.payload?.statusCode
    if (connection === 'close') {
      if (webCancelled || sock._webCancelled) {
        try { sock.ev.removeAllListeners() } catch {}
        try { sock.ws?.close() } catch {}
        const idx = global.conns.indexOf(sock)
        if (idx >= 0) global.conns.splice(idx, 1)
        return
      }
      if (this._reconnectPending) return
      this._reconnectPending = true
      try {
      const elapsed = Date.now() - startedAt
      if (fromWeb && !state.creds.registered) {
        if (reason === 405 || reason === 401 || reason === 403 || elapsed >= 120000) {
          try { sock.ev.removeAllListeners() } catch {}
          try { sock.ws?.close() } catch {}
          const idx = global.conns.indexOf(sock)
          if (idx >= 0) global.conns.splice(idx, 1)
          clearSQLiteSession(pathMichiJadiBot)
          callbacks?.onClose?.({ reason, loggedOut: true, expired: elapsed >= 120000 })
          return
        }
        if ([428, 408].includes(reason)) {
          if (webPairingRetries >= 2) {
            try { sock.ev.removeAllListeners() } catch {}
            try { sock.ws?.close() } catch {}
            const idx = global.conns.indexOf(sock)
            if (idx >= 0) global.conns.splice(idx, 1)
            clearSQLiteSession(pathMichiJadiBot)
            callbacks?.onClose?.({ reason, loggedOut: true, expired: false })
            return
          }
          webPairingRetries += 1
          pairingSent = false
        }
      }
      const subReconnectCount = sock._reconnectCount || 0
      if (subReconnectCount >= 20) {
        console.log(chalk.bold.redBright(`\n┆ Sesión (+${path.basename(pathMichiJadiBot)}) alcanzó máximo de reconexiones. Reintentando limpiar...`))
        try { sock.ev.removeAllListeners() } catch {}
        try { sock.ws?.close() } catch {}
        const idx = global.conns.indexOf(sock)
        if (idx >= 0) global.conns.splice(idx, 1)
        return
      }
      const backoff = Math.min(3000 * Math.pow(2, subReconnectCount), 30000)
      sock._reconnectCount = subReconnectCount + 1

      if ([428, 408, 515, 500, 502].includes(reason)) {
        console.log(chalk.bold.magentaBright(`\n┆ Conexión interrumpida (+${path.basename(pathMichiJadiBot)}), código: ${reason}. Reconectando en ${Math.round(backoff/1000)}s...`))
        await delay(backoff)
        await creloadHandler(true).catch(console.error)
        return
      }

      if (reason === 440) {
        console.log(chalk.bold.magentaBright(`\n┆ La conexión (+${path.basename(pathMichiJadiBot)}) fue reemplazada. Reintentando en 15s...`))
        if (subReconnectCount < 5) {
          await delay(15000)
          await creloadHandler(true).catch(console.error)
        }
        return
      }

      if (reason === 405 || reason === 401 || reason === 403) {
        console.log(chalk.bold.magentaBright(`\n┆ La sesión (+${path.basename(pathMichiJadiBot)}) fue cerrada o tiene credenciales inválidas.`))
        try { sock.ev.removeAllListeners() } catch {}
        try { sock.ws?.close() } catch {}
        const idx = global.conns.indexOf(sock)
        if (idx >= 0) global.conns.splice(idx, 1)
        let savedConfigJson = null
        const cfgFile = path.join(pathMichiJadiBot, 'config.json')
        try { if (fs.existsSync(cfgFile)) savedConfigJson = fs.readFileSync(cfgFile, 'utf8') } catch {}
        clearSQLiteSession(pathMichiJadiBot)
        fs.rmSync(pathMichiJadiBot, { recursive: true, force: true })
        if (savedConfigJson) {
          try {
            fs.mkdirSync(pathMichiJadiBot, { recursive: true })
            fs.writeFileSync(cfgFile, savedConfigJson)
          } catch {}
        }
        callbacks?.onClose?.({ reason, loggedOut: true, expired: false })
        return
      }

      await delay(backoff)
      return await creloadHandler(true).catch(console.error)
      } finally { this._reconnectPending = false }
    }

    if (connection === 'open') {
      sock._reconnectCount = 0
      await joinChannels(sock)
      await sock.newsletterFollow('120363403739366547@newsletter').catch(() => {})
      const userJid = sock.authState.creds.me?.jid || sock.authState.creds.me?.id || `${path.basename(pathMichiJadiBot)}@s.whatsapp.net`
      const userName = sock.authState.creds.me?.name || 'Anónimo'
      console.log(chalk.bold.cyanBright(`\n❒⸺⸺⸺⸺【• SUB-BOT •】⸺⸺⸺⸺❒\n│\n│ ❍ ${userName} (+${path.basename(pathMichiJadiBot)}) conectado exitosamente.\n│\n❒⸺⸺⸺【• CONECTADO •】⸺⸺⸺❒`))
      sock.isInit = true
      sock.uptime = sock.uptime || Date.now()
      if (!global.conns.includes(sock)) global.conns.push(sock)
      if (typeof callbacks?.onOpen === 'function') {
        callbacks.onOpen({
          jid: userJid,
          number: extractPhone(userJid) || path.basename(pathMichiJadiBot),
          name: userName
        })
      }
      if (options.fromCommand && m?.chat && conn?.sendMessage) {
        const userSender = m?.sender || userJid
        await conn.sendMessage(m.chat, { text: isSubBotConnected(userSender) ? `> @${userSender.split('@')[0]}, ❐ Has registrado un nuevo _shadow_ *Sub-Bot* 👻` : `> ❀ Has registrado un nuevo *Sub-Bot!* [@${userSender.split('@')[0]}]`, mentions: [userSender] }, { quoted: m }).catch(() => {})
      }
    }
  }

  let handlerModule = await loadHandlerModule()
  const creloadHandler = async function (restatConn) {
    try {
      const Handler = await loadHandlerModule()
      if (typeof Handler?.handler === 'function') handlerModule = Handler
    } catch (e) {
      console.error('⚠︎ Error al recargar handler:', e)
    }

    if (restatConn) {
      const oldChats = sock.chats
      const oldSock = sock
      const reconnectCount = sock._reconnectCount || 0
      try {
        const freshAuth = await useSQLiteAuthState(pathMichiJadiBot)
        state = freshAuth.state
        saveCreds = freshAuth.saveCreds
        connectionOptions.auth = { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })) }
      } catch {}
      try { sock.ev.removeAllListeners() } catch {}
      try { sock.end?.(new Error("Restarting")); sock.ws?.close() } catch {}
      sock = makeWASocket(connectionOptions, { chats: oldChats })
      sock._reconnectCount = reconnectCount
      const connectionIndex = global.conns.indexOf(oldSock)
      if (connectionIndex !== -1) global.conns[connectionIndex] = sock
      sock.isInit = false
      sock.isPairingRequested = false
      isInit = true
    }

    sock._sessionPath = path.resolve(pathMichiJadiBot)
    sock._reconnect = () => creloadHandler(true)

    if (!isInit) {
      sock.ev.off('messages.upsert', sock.handler)
      sock.ev.off('connection.update', sock.connectionUpdate)
      sock.ev.off('creds.update', sock.credsUpdate)
      if (sock.participantsUpdate) sock.ev.off('group-participants.update', sock.participantsUpdate)
    }

    const activeSocket = sock
    sock.handler = update => handlerModule.handler.call(activeSocket, update).catch(error => console.error('[SUB-BOT] Error procesando mensajes:', error))
    sock.participantsUpdate = update => handlerModule.participantsUpdate?.call(activeSocket, update).catch(error => console.error('[SUB-BOT] Error en participantsUpdate:', error))
    sock.connectionUpdate = connectionUpdate.bind(sock)
    sock.credsUpdate = saveCreds.bind(sock, true)
    sock.ev.on('messages.upsert', sock.handler)
    sock.ev.on('group-participants.update', sock.participantsUpdate)
    sock.ev.on('connection.update', sock.connectionUpdate)
    sock.ev.on('creds.update', sock.credsUpdate)
    isInit = false
    return true
  }

  await creloadHandler(false)
  return {
    getSocket: () => sock,
    cancel: () => {
      webCancelled = true
      if (sock) sock._webCancelled = true
      try { sock?.ev?.removeAllListeners() } catch {}
      try { sock?.end?.(new Error('Cancelled')) } catch {}
      try { sock?.ws?.close() } catch {}
      const idx = global.conns.indexOf(sock)
      if (idx >= 0) global.conns.splice(idx, 1)
    }
  }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function msToTime(duration) {
  const seconds = Math.floor((duration / 1000) % 60)
  const minutes = Math.floor((duration / (1000 * 60)) % 60)
  return `${minutes < 10 ? '0' + minutes : minutes} m y${seconds < 10 ? '0' + seconds : seconds} s `
}

async function joinChannels(sock) {
  for (const value of Object.values(global.ch || {})) {
    if (typeof value === 'string' && value.endsWith('@newsletter')) await sock.newsletterFollow(value).catch(() => {})
  }
}
