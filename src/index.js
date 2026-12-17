process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '1'
import './settings.js'
import '../plugins/sistema/_fakes.js'
import cfonts from 'cfonts'
import { createRequire } from 'module'
import { fileURLToPath, pathToFileURL } from 'url'
import { platform } from 'process'
import fs, { readdirSync, existsSync, mkdirSync, readFileSync, rmSync, watch } from 'fs'
import yargs from 'yargs'
import { spawn } from 'child_process'
import { MichiJadiBot } from '../plugins/subbots/subs-conexion.js'
import { startWebApi, stopWebApi } from '../lib/web-api.js'
import chalk from 'chalk'
import os from 'os'
import boxen from 'boxen'
import pino from 'pino'
import path, { join } from 'path'
import { Boom } from '@hapi/boom'
import { makeWASocket, protoType, serialize } from '../lib/simple.js'
import { SQLiteLow, useSQLiteAuthState, clearSQLiteSession, closeAllSqlite, listRegisteredSessions } from '../lib/sqlite-db.js'
import { peekGroup, invalidateGroup } from '../lib/group-cache.js'
import { DisconnectReason, fetchLatestBaileysVersion, makeCacheableSignalKeyStore, jidNormalizedUser, Browsers } from '@whiskeysockets/baileys'
import { getViewOnceMessage } from '../lib/viewonce-cache.js'
import { bindVistoEmoji } from '../lib/visto-emoji.js'
import { bindChatStyle } from '../lib/chat-style.js'
import { parsePhoneNumber } from 'awesome-phonenumber'
import readline from 'readline'
import qrcodeTerminal from 'qrcode-terminal'
import NodeCache from 'node-cache'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const pairingRetryLimit = 40
const pairingRetryDelay = 5000
const fatalLogger = pino({ level: 'fatal' }).child({ level: 'fatal' })

let { say } = cfonts

function showStartupDesign() {
  console.clear()
  say('ShadowBot', {
    font: 'block',
    align: 'center',
    colors: ['cyan', 'magenta'],
    background: 'transparent',
    letterSpacing: 1,
    lineHeight: 1,
    space: true,
  })
  say(`SHADOW-BOT-MD  •  v${global.vs?.replace('^', '') || '1.3.2'}`, {
    font: 'console',
    align: 'center',
    colors: ['magenta', 'cyan'],
  })
  console.log('\n' + boxen(
    chalk.cyanBright.bold('  ✦ Sistema listo para iniciar ✦\n\n') +
    chalk.white('  Bot          ') + chalk.magenta('ShadowBot\n') +
    chalk.white('  Plataforma   ') + chalk.magenta('WhatsApp Multi-Device\n') +
    chalk.white('  Node.js      ') + chalk.magenta(process.version),
    {
      padding: { top: 0, bottom: 1, left: 2, right: 3 },
      margin: { left: 2, right: 2 },
      borderStyle: 'double',
      borderColor: 'cyan',
      title: chalk.cyan.bold(' ✦ SHADOW-BOT-MD ✦ '),
      titleAlignment: 'center',
    }
  ) + '\n')
}

function showLoginMenu() {
  console.log(boxen(
    chalk.yellowBright.bold('  Selecciona el método de inicio:\n\n') +
    chalk.green.bold('  1') + chalk.white('  ➜ Código QR             ') + chalk.gray('(escanea con la cámara)\n') +
    chalk.cyan.bold('  2') + chalk.white('  ➜ Código de 8 dígitos   ') + chalk.gray('(vincula con tu número)'),
    {
      padding: 1,
      margin: { left: 2, right: 2 },
      borderStyle: 'round',
      borderColor: 'magenta',
      title: chalk.magenta.bold(' 🚀 INICIO DE SESIÓN '),
      titleAlignment: 'center',
    }
  ) + '\n')
}

showStartupDesign()
protoType()
serialize()

fs.mkdirSync('tmp', { recursive: true });
global.__filename = function filename(pathURL = import.meta.url, rmPrefix = platform !== 'win32') {
return rmPrefix ? /file:\/\/\//.test(pathURL) ? fileURLToPath(pathURL) : pathURL : pathToFileURL(pathURL).toString();
}; global.__dirname = function dirname(pathURL) {
return path.dirname(global.__filename(pathURL, true))
}; global.__require = function require(dir = import.meta.url) {
return createRequire(dir)
}

global.timestamp = {start: new Date}
const __dirname = global.__dirname(import.meta.url)
global.opts = new Object(yargs(process.argv.slice(2)).exitProcess(false).parse())
global.prefix = new RegExp('^[#!./]')

global.db = new SQLiteLow(typeof opts['db'] === 'string' && !/https?:\/\//.test(opts['db']) ? opts['db'] : undefined, 'database.json')
global.DATABASE = global.db
global.loadDatabase = async function loadDatabase() {
if (global.db.data !== null) return global.db.data
if (global.db._readPromise) return global.db._readPromise
global.db._readPromise = (async () => {
await global.db.read()
global.db.data = {
users: {}, chats: {}, stats: {}, msgs: {}, sticker: {}, settings: {},
...(global.db.data || {}),
}
return global.db.data
})()
try { return await global.db._readPromise }
finally { global.db._readPromise = null }
}
await loadDatabase()

const sessionCredsPath = join(global.sessions, 'creds.json')
if (existsSync(sessionCredsPath)) {
try {
const sessionCreds = JSON.parse(readFileSync(sessionCredsPath, 'utf8'))
if (sessionCreds?.registered !== true) {
clearSQLiteSession(global.sessions)
rmSync(global.sessions, { recursive: true, force: true })
console.log(chalk.yellowBright('\n⚠ Sesión de vinculación incompleta eliminada. Iniciando una nueva vinculación...\n'))
}
} catch {
clearSQLiteSession(global.sessions)
rmSync(global.sessions, { recursive: true, force: true })
}
}

const { state, saveCreds: _initialSaveCreds } = await useSQLiteAuthState(global.sessions)
let saveCreds = _initialSaveCreds
async function refreshPrincipalAuth() {
try {
const fresh = await useSQLiteAuthState(global.sessions)
state.creds = fresh.state.creds
state.keys = fresh.state.keys
saveCreds = fresh.saveCreds
connectionOptions.auth.creds = state.creds
connectionOptions.auth.keys = makeCacheableSignalKeyStore(state.keys, fatalLogger)
if (global.conn) global.conn.credsUpdate = saveCreds.bind(global.conn, true)
} catch {}
}
let currentBaileysVersion
try {
const latestBaileys = await Promise.race([
  fetchLatestBaileysVersion(),
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))
])
currentBaileysVersion = latestBaileys?.version
global.__baileysVersion = currentBaileysVersion
if (currentBaileysVersion) console.log(chalk.gray(`[ Baileys ] Versión Web: ${currentBaileysVersion.join('.')}`))
} catch (error) {
console.log(chalk.gray(`[ Baileys ] Usando versión integrada: ${error.message}`))
}
const msgRetryCounterMap = new Map()
const msgRetryCounterCache = new NodeCache({ stdTTL: 3600, checkperiod: 120, useClones: false })
const userDevicesCache = new NodeCache({ stdTTL: 3600, checkperiod: 300, useClones: false })
let phoneNumber = process.env.BOT_NUMBER || process.env.PHONE_NUMBER || global.botNumber
const methodCodeQR = process.argv.includes("qr") || process.argv.includes("--qr")
const methodCode = process.argv.includes("code") || process.argv.includes("--code")
const MethodMobile = process.argv.includes("mobile") || process.argv.includes("--mobile")
const colors = chalk.bold.white
const qrOption = chalk.blueBright
const textOption = chalk.cyan
const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const question = (texto) => new Promise((resolver) => rl.question(texto, resolver))
let opcion
if (methodCodeQR) {
opcion = '1'
}
if (!methodCodeQR && !methodCode && !state.creds.registered) {
if (!process.stdin.isTTY) {
opcion = phoneNumber ? '2' : '1'
console.log(chalk.yellowBright(`\n⚠ Sin terminal interactiva: se usará el método ${opcion === '2' ? 'código de 8 dígitos' : 'QR'} automáticamente.\n`))
} else {
 showLoginMenu()
do {
opcion = await question(chalk.magentaBright('  ➤ Opción [1/2]: '))
if (!/^[1-2]$/.test(opcion)) {
console.log(chalk.bold.redBright(`No se permiten numeros que no sean 1 o 2, tampoco letras o símbolos especiales.`))
}} while (opcion !== '1' && opcion !== '2' || state.creds.registered)
}
}

console.info = () => { }

const connectionOptions = {
logger: pino({ level: 'silent' }),
printQRInTerminal: false,
mobile: MethodMobile,
browser: (!state.creds.registered
  ? (typeof Browsers?.ubuntu === 'function' ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4'])
  : (typeof Browsers?.android === 'function' ? Browsers.android('13') : ['Ubuntu', 'Chrome', '22.04.4'])),
...(currentBaileysVersion ? { version: currentBaileysVersion } : {}),
auth: {
creds: state.creds,
keys: makeCacheableSignalKeyStore(state.keys, fatalLogger),
},
 markOnlineOnConnect: false,
generateHighQualityLinkPreview: false,
syncFullHistory: false,
shouldSyncHistoryMessage: () => false,
shouldIgnoreJid: (jid) => jid === 'status@broadcast' || jid?.endsWith('@newsletter'),
getMessage: async (key) => {
try {
const cachedVo = getViewOnceMessage(key)
if (cachedVo) return cachedVo
let jid = jidNormalizedUser(key.remoteJid);
let msg = global.conn?.chats?.[jid]?.messages?.[key.id]
return msg?.message
} catch (error) {
return undefined
}},
msgRetryCounterCache: msgRetryCounterCache || new Map(),
userDevicesCache: userDevicesCache || new Map(),
defaultQueryTimeoutMs: 60000,
cachedGroupMetadata: async (jid) => peekGroup(globalThis.conn, jid)?.data,
keepAliveIntervalMs: 30000,
maxIdleTimeMs: 120000,
}

let reloadHandlerImpl
global.reloadHandler = async (...args) => {
while (!reloadHandlerImpl) await delay(100)
return reloadHandlerImpl(...args)
}

function resetPairingState() {
delete state.creds.me
delete state.creds.pairingCode
delete state.creds.pairingEphemeralKeyPair
global._pairingCodeIssued = false
global._pairingRequestStarted = false
global._pairingCodePromise = null
global._pairingRequested = false
}

async function requestPairingCodeOnce() {
if (global._pairingCodePromise) return global._pairingCodePromise
global._pairingCodePromise = (async () => {
global._pairingRequestStarted = true
global._pairingRequested = true
console.log(chalk.cyanBright(`\n📱 Solicitando código de vinculación para +${global._pairingNumber}...`))
for (let attempt = 0; attempt < 30; attempt++) {
try {
 if (state.creds.registered || global.conn?.user?.id || global._pairingCodeIssued) return
for (let w = 0; w < 20 && !(global.conn?.ws?.isOpen || global.conn?.ws?.socket?.readyState === 1 || global.conn?.ws?.readyState === 1); w++) await delay(250)
let codeBot = await global.conn.requestPairingCode(String(global._pairingNumber).replace(/\D/g, ''))
codeBot = codeBot?.match(/.{1,4}/g)?.join("-") || codeBot
global._pairingCodeIssued = true
 console.log('\n' + boxen(
   chalk.magentaBright.bold('  ✦ CÓDIGO DE VINCULACIÓN ✦\n\n') +
   chalk.white('  Ingresa este código en WhatsApp:\n\n') +
   chalk.bgMagenta.white.bold(`       ${codeBot}       `) +
     chalk.gray('\n\n  Si WhatsApp cierra el canal, se generará otro código.'),
   {
     padding: { top: 0, bottom: 1, left: 2, right: 3 },
     margin: { left: 2, right: 2 },
     borderStyle: 'double',
     borderColor: 'magenta',
     title: chalk.magenta.bold(' 🔐 SHADOW-BOT-MD '),
     titleAlignment: 'center',
   }
 ) + '\n')
return
} catch (e) {
if (attempt === 29) {
console.log(chalk.bold.redBright(`\n⚠︎ WhatsApp no pudo entregar el código: ${e.message}`))
return
}
await delay(2000)
}
}
})()
return global._pairingCodePromise
}

async function requestPairingCodeWhenSocketIsReady() {
 for (let attempt = 0; attempt < 150; attempt++) {
 const socket = global.conn?.ws
 const readyState = socket?.readyState
 const socketIsOpen = socket?.isOpen === true || readyState === 1
 const socketIsClosed = socket?.isClosed === true || socket?.isClosing === true || readyState === 3
 if (socketIsOpen) {
return requestPairingCodeOnce()
}
 if (socketIsClosed) return
await delay(100)
}
console.log(chalk.yellowBright('\n⚠︎ El canal de WhatsApp no estuvo listo para solicitar el código.'))
}

if (!state.creds.registered) {
if (opcion === '2' || methodCode) {
opcion = '2'
if (phoneNumber) {
global._pairingNumber = phoneNumber.replace(/[^0-9]/g, '')
} else {
do {
phoneNumber = await question(chalk.bgBlack(chalk.bold.greenBright(`[ 🍂 ]  Por favor, Ingrese el número de WhatsApp.\n${chalk.bold.magentaBright('---> ')}`)))
phoneNumber = phoneNumber.replace(/\D/g,'')
if (!phoneNumber.startsWith('+')) {
phoneNumber = `+${phoneNumber}`
}} while (!await isValidPhoneNumber(phoneNumber))
rl.close()
global._pairingNumber = phoneNumber.replace(/\D/g, '')
}
}}

global.conn = makeWASocket(connectionOptions)
conn.connectionUpdate = connectionUpdate.bind(conn)
conn.credsUpdate = saveCreds
conn.ev.on('connection.update', conn.connectionUpdate)
conn.ev.on('creds.update', conn.credsUpdate)
global._reconnectAttempts = 0
global._pairingCodeIssued = false
global._pairingRequestStarted = false
global._pairingReconnectScheduled = false
global._pairingCodePromise = null
global._pairingCloseNoticeShown = false
conn.isInit = false
conn.well = false
conn.logger.info(`[ 🍐 ]  H E C H O\n`)
if (!opts['test']) {
let writingDatabase = false
if (global.db) setInterval(async () => {
if (writingDatabase) return
writingDatabase = true
try {
if (global.db.data) await global.db.write()
} catch (error) { console.error('Error guardando SQLite:', error) }
finally { writingDatabase = false }
}, 30 * 1000)

const flushAndClose = () => {
try { stopWebApi() } catch {}
try { if (global.db?.data) global.db.write() } catch {}
closeAllSqlite()
}
process.once('SIGINT', () => { flushAndClose(); process.exit(0) })
process.once('SIGTERM', () => { flushAndClose(); process.exit(0) })
}

if (!state.creds.registered && (opcion === '2' || methodCode) && global._pairingNumber) {
  setTimeout(() => {
    requestPairingCodeWhenSocketIsReady().catch(console.error)
  }, 2000)
}

const lidCache = global.__shadowLidCache || (global.__shadowLidCache = new Map())
const MAX_LID_CACHE = 5000
function setLidCache(k, v) {
if (lidCache.size >= MAX_LID_CACHE) lidCache.delete(lidCache.keys().next().value)
lidCache.set(k, v)
}

async function resolveLidToRealJid(lidJid, groupJid, maxRetries = 2, retryDelay = 1000) {
if (!lidJid?.endsWith("@lid") || !groupJid?.endsWith("@g.us")) return lidJid?.includes("@") ? lidJid : `${lidJid}@s.whatsapp.net`
const cached = lidCache.get(lidJid)
if (cached) return cached
const lidToFind = lidJid.split("@")[0]
for (let attempts = 0; attempts < maxRetries; attempts++) {
try {
const metadata = await conn.groupMetadata(groupJid)
if (!metadata?.participants) throw new Error("No se obtuvieron participantes")
for (const participant of metadata.participants) {
if (participant.lid?.split('@')[0] === lidToFind && participant.phoneNumber) {
setLidCache(lidJid, participant.phoneNumber)
return participant.phoneNumber
}
}
setLidCache(lidJid, lidJid)
return lidJid
} catch {
if (attempts + 1 >= maxRetries) {
setLidCache(lidJid, lidJid)
return lidJid
}
await delay(retryDelay)
}
}
return lidJid
}

async function extractAndProcessLids(text, groupJid) {
if (!text) return text
const lidMatches = text.match(/\d+@lid/g) || []
let processedText = text
for (const lid of lidMatches) {
try {
const realJid = await resolveLidToRealJid(lid, groupJid);
processedText = processedText.replace(new RegExp(lid, 'g'), realJid)
} catch (e) {
console.error(`Error procesando LID ${lid}:`, e)
}}
return processedText
}

async function processLidsInMessage(message, groupJid) {
if (!message || !message.key) return message
try {
const messageCopy = {
key: {...message.key},
message: message.message ? {...message.message} : undefined,
...(message.quoted && {quoted: {...message.quoted}}),
...(message.mentionedJid && {mentionedJid: [...message.mentionedJid]})
}
const remoteJid = messageCopy.key.remoteJid || groupJid
if (messageCopy.key?.participant?.endsWith('@lid')) { messageCopy.key.participant = await resolveLidToRealJid(messageCopy.key.participant, remoteJid) }
if (messageCopy.message?.extendedTextMessage?.contextInfo?.participant?.endsWith('@lid')) { messageCopy.message.extendedTextMessage.contextInfo.participant = await resolveLidToRealJid( messageCopy.message.extendedTextMessage.contextInfo.participant, remoteJid ) }
if (messageCopy.message?.extendedTextMessage?.contextInfo?.mentionedJid) {
const mentionedJid = messageCopy.message.extendedTextMessage.contextInfo.mentionedJid
if (Array.isArray(mentionedJid)) {
for (let i = 0; i < mentionedJid.length; i++) {
if (mentionedJid[i]?.endsWith('@lid')) {
mentionedJid[i] = await resolveLidToRealJid(mentionedJid[i], remoteJid)
}}}}
if (messageCopy.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.contextInfo?.mentionedJid) {
const quotedMentionedJid = messageCopy.message.extendedTextMessage.contextInfo.quotedMessage.extendedTextMessage.contextInfo.mentionedJid;
if (Array.isArray(quotedMentionedJid)) {
for (let i = 0; i < quotedMentionedJid.length; i++) {
if (quotedMentionedJid[i]?.endsWith('@lid')) {
quotedMentionedJid[i] = await resolveLidToRealJid(quotedMentionedJid[i], remoteJid)
}}}}
if (messageCopy.message?.conversation) { messageCopy.message.conversation = await extractAndProcessLids(messageCopy.message.conversation, remoteJid) }
if (messageCopy.message?.extendedTextMessage?.text) { messageCopy.message.extendedTextMessage.text = await extractAndProcessLids(messageCopy.message.extendedTextMessage.text, remoteJid) }
if (messageCopy.message?.extendedTextMessage?.contextInfo?.participant && !messageCopy.quoted) {
const quotedSender = await resolveLidToRealJid( messageCopy.message.extendedTextMessage.contextInfo.participant, remoteJid );
messageCopy.quoted = { sender: quotedSender, message: messageCopy.message.extendedTextMessage.contextInfo.quotedMessage }
}
return messageCopy
} catch (e) {
console.error('Error en processLidsInMessage:', e)
return message
}}

async function connectionUpdate(update) {
if (this !== global.conn) return
const {connection, lastDisconnect, isNewLogin, qr} = update
global.stopped = connection
if (isNewLogin) conn.isInit = true
if (global.db.data == null) loadDatabase()
if (qr && !state.creds.registered && (opcion === '2' || methodCode) && global._pairingNumber && !global._pairingCodeIssued && !global._pairingRequestStarted) {
  void requestPairingCodeWhenSocketIsReady().catch(error => {
    console.log(chalk.redBright(`\n⚠︎ No se pudo solicitar el código: ${error.message}`))
  })
}
if (qr && !state.creds.registered && (opcion == '1' || methodCodeQR)) {
console.log(chalk.green.bold(`\n[ ✿ ]  Escanea este código QR con WhatsApp:\n`))
try {
await new Promise((resolve, reject) => {
qrcodeTerminal.generate(qr, { small: true }, (output) => {
if (output) {
console.log(output)
resolve()
} else {
reject(new Error('No se generó salida para el QR'))
}})
})
} catch (qrError) {
console.log(chalk.redBright(`[ QR ] No se pudo mostrar el QR en la terminal: ${qrError.message}`))
}
}
 if (connection === "open") {
if (conn.user?.id) {
global._pairingRetries = 0
global._reconnectAttempts = 0
const userJid = jidNormalizedUser(conn.user.id)
const userName = conn.user.name || conn.user.verifiedName || "Desconocido"
await joinChannels(conn)
  const number = conn.user.id?.split(':')[0]?.split('@')[0] || '—'
  console.log('\n' + boxen(
    chalk.greenBright.bold('  ✦ BOT CONECTADO EXITOSAMENTE ✦\n\n') +
    chalk.white('  🤖 Bot        ') + chalk.cyan('ShadowBot\n') +
    chalk.white('  👤 Cuenta     ') + chalk.cyan(userName) + '\n' +
    chalk.white('  📱 Número     ') + chalk.cyan(number) + '\n' +
    chalk.white('  🟢 Node.js    ') + chalk.cyan(process.version) + '\n' +
    chalk.white('  🖥️  Sistema    ') + chalk.cyan(os.platform()),
    {
      padding: { top: 0, bottom: 1, left: 2, right: 3 },
      margin: { left: 2, right: 2 },
      borderStyle: 'double',
      borderColor: 'green',
      title: chalk.green.bold(' ✦ WhatsApp Online ✦ '),
      titleAlignment: 'center',
    }
  ) + '\n')
}}
let reason = new Boom(lastDisconnect?.error)?.output?.statusCode
if (connection === 'close') {
    if (this._reconnectPending) return
    this._reconnectPending = true
    try {
    const isAuthenticated = !!(conn?.user?.id)
    const manualPairing = (opcion === '2' || methodCode) && !state.creds.registered
    if (manualPairing) {
        console.log(chalk.bold.redBright(`\n[DEBUG] Motivo de cierre -> código: ${reason || 'sin código'} | mensaje: ${lastDisconnect?.error?.message || 'sin mensaje'}`))
        if (global._pairingCodeIssued && !global._pairingCloseNoticeShown) {
            global._pairingCloseNoticeShown = true
            console.log(chalk.bold.yellowBright(`\n⚠︎ WhatsApp cerró el canal (428). Se generará un código nuevo...`))
        } else if (!global._pairingCodeIssued && !global._pairingCloseNoticeShown) {
            global._pairingCloseNoticeShown = true
            console.log(chalk.bold.yellowBright(`\n⚠︎ WhatsApp cerró el canal antes de entregar el código. Reintentando...`))
        }
        if (reason === DisconnectReason.loggedOut || reason === 401) {
            resetPairingState()
        }
        if ((global._pairingRetries || 0) >= pairingRetryLimit) return
        if (global._pairingReconnectScheduled) return
        global._pairingRetries = (global._pairingRetries || 0) + 1
        global._pairingReconnectScheduled = true
        setTimeout(async () => {
          global._pairingReconnectScheduled = false
          global._pairingCloseNoticeShown = false
          global._pairingCodeIssued = false
          global._pairingRequested = false
          global._pairingRequestStarted = false
          global._pairingCodePromise = null
          await global.reloadHandler(true).catch(console.error)
          requestPairingCodeWhenSocketIsReady().catch(() => {})
        }, global._pairingCodeIssued ? pairingRetryDelay : 12000)
        return
    }
    if (reason === DisconnectReason.badSession || reason === 502) {
global._reconnectAttempts = (global._reconnectAttempts || 0) + 1
const backoff = Math.min(5000 * Math.pow(2, global._reconnectAttempts - 1), 60000)
console.log(chalk.bold.cyanBright(`\n⚠︎ Sesión temporalmente inválida (código ${reason}), revalidando sin borrar credenciales y reconectando en ${Math.round(backoff/1000)}s...`))
await delay(backoff)
await refreshPrincipalAuth().catch(() => {})
await global.reloadHandler(true).catch(console.error)
} else if (reason === DisconnectReason.connectionClosed) {
if (!isAuthenticated) {
if (opcion === '2' || methodCode) {
if ((global._pairingRetries || 0) >= pairingRetryLimit) return
global._pairingRetries = (global._pairingRetries || 0) + 1
console.log(chalk.bold.magentaBright(`\n♻ Reconectando (${global._pairingRetries}/${pairingRetryLimit})...`))
await delay(pairingRetryDelay)
await global.reloadHandler(true).catch(console.error)
}
return
}
console.log(chalk.bold.magentaBright(`\n♻ Reconectando la conexión del Bot...`))
await delay(3000)
await global.reloadHandler(true).catch(console.error)
} else if (reason === DisconnectReason.connectionLost) {
if (!isAuthenticated) {
if (opcion === '2' || methodCode) {
if ((global._pairingRetries || 0) >= pairingRetryLimit) return
global._pairingRetries = (global._pairingRetries || 0) + 1
await delay(pairingRetryDelay)
await global.reloadHandler(true).catch(console.error)
}
return
}
console.log(chalk.bold.blueBright(`\n⚠︎ Conexión perdida con el servidor, reconectando el Bot...`))
await delay(3000)
await global.reloadHandler(true).catch(console.error)
    } else if (reason === DisconnectReason.connectionReplaced) {
        console.log(chalk.bold.yellowBright(`\nꕥ La conexión del Bot ha sido reemplazada, intentando reconectar...`))
        await delay(5000)
        await global.reloadHandler(true).catch(console.error)
    } else if (reason === DisconnectReason.loggedOut) {
        if (!isAuthenticated) {
            if ((global._pairingRetries || 0) >= pairingRetryLimit) return
            global._pairingRetries = (global._pairingRetries || 0) + 1
            global._pairingRequested = false
            console.log(chalk.bold.yellowBright(`\n⚠︎ Sesión de vinculación cerrada. Nuevo intento en ${pairingRetryDelay / 1000}s (${global._pairingRetries}/${pairingRetryLimit})...`))
            await delay(pairingRetryDelay)
            await global.reloadHandler(true).catch(console.error)
            return
        }
        console.log(chalk.bold.redBright(`\n⚠︎ Sesión cerrada por WhatsApp, revalidando credenciales guardadas sin borrarlas...`))
        global._reconnectAttempts = (global._reconnectAttempts || 0) + 1
        if (global._reconnectAttempts > 10) {
        console.log(chalk.bold.redBright(`\n⚠︎ Se superó el máximo de reintentos. Vincula de nuevo con "code" o "qr". No se borró Sessions/Principal.`))
        return
        }
        await delay(5000)
        await global.reloadHandler(true).catch(console.error)
} else if (reason === DisconnectReason.restartRequired) {
if (!isAuthenticated) {
if (opcion === '2' || methodCode) {
if ((global._pairingRetries || 0) >= pairingRetryLimit) return
global._pairingRetries = (global._pairingRetries || 0) + 1
await delay(pairingRetryDelay)
await global.reloadHandler(true).catch(console.error)
}
return
}
console.log(chalk.bold.cyanBright(`\n♻ Conectando el Bot con el servidor...`))
await delay(3000)
await global.reloadHandler(true).catch(console.error)
} else if (reason === DisconnectReason.timedOut) {
if (!isAuthenticated) {
if (opcion === '2' || methodCode) {
if ((global._pairingRetries || 0) >= pairingRetryLimit) return
global._pairingRetries = (global._pairingRetries || 0) + 1
await delay(pairingRetryDelay)
await global.reloadHandler(true).catch(console.error)
}
return
}
console.log(chalk.bold.yellowBright(`\n♻ Conexión agotada, reconectando el Bot...`))
await delay(5000)
await global.reloadHandler(true).catch(console.error)
    } else {
        if (!isAuthenticated) {
if (opcion === '2' || methodCode) {
if ((global._pairingRetries || 0) >= pairingRetryLimit) return
global._pairingRetries = (global._pairingRetries || 0) + 1
await delay(pairingRetryDelay)
await global.reloadHandler(true).catch(console.error)
}
return
}
        global._reconnectAttempts = (global._reconnectAttempts || 0) + 1
        const backoff = Math.min(3000 * Math.pow(2, global._reconnectAttempts - 1), 60000)
        console.log(chalk.bold.redBright(`\n⚠︎ Conexión cerrada (razón: ${reason}), reconectando en ${Math.round(backoff/1000)}s...`))
        await delay(backoff)
        await global.reloadHandler(true).catch(console.error)
        if (connection === 'open') global._reconnectAttempts = 0
    }} finally { this._reconnectPending = false }
}}
process.on('uncaughtException', console.error)
process.on('unhandledRejection', (err) => {
if (err?.message?.includes('Connection Closed') || err?.message?.includes('not opened')) return
console.error(err)
})
let isInit = true
let handler = await import('./handler.js')
global._reloading = false
reloadHandlerImpl = async function(restatConn) {
if (global._reloading) return
global._reloading = true
try {
const Handler = restatConn || isInit ? handler : await import(`./handler.js?update=${Date.now()}`);
if (Object.keys(Handler || {}).length) handler = Handler
} catch (e) {
console.error(e);
}
try {
    if (restatConn) {
        await refreshPrincipalAuth().catch(() => {})
        const oldChats = global.conn.chats
        try {
            conn.ev.removeAllListeners()
            conn.end?.(new Error('Restarting'))
            global.conn.ws.close()
            await delay(2000)
        } catch { }
        conn.ev.removeAllListeners()
        const newConn = makeWASocket(connectionOptions, {chats: oldChats})
        global.conn = newConn
        isInit = true
    }
if (conn.handler) conn.ev.off('messages.upsert', conn.handler)
if (conn.participantsUpdate) conn.ev.off('group-participants.update', conn.participantsUpdate)
if (conn.groupsUpdate) conn.ev.off('groups.update', conn.groupsUpdate)
if (conn.lidMappingUpdate) conn.ev.off('lid-mapping.update', conn.lidMappingUpdate)
if (conn.connectionUpdate) conn.ev.off('connection.update', conn.connectionUpdate)
if (conn.credsUpdate) conn.ev.off('creds.update', conn.credsUpdate)
const activeSocket = conn
conn.handler = (update) => handler.handler.call(activeSocket, update).catch(error => console.error('Error procesando mensajes:', error))
conn.participantsUpdate = (update) => handler.participantsUpdate?.call(activeSocket, update).catch(error => console.error('Error en participantsUpdate:', error))
conn.groupsUpdate = (updates) => {
  if (!Array.isArray(updates)) return
  for (const u of updates) if (u?.id) invalidateGroup(activeSocket, u.id)
}
conn.lidMappingUpdate = (mapping) => {
  const list = Array.isArray(mapping) ? mapping : [mapping]
  for (const item of list) {
    const lid = item?.lid ? String(item.lid).trim().replace(/:\d+@/, '@').toLowerCase() : ''
    const pn = item?.pn ? String(item.pn).trim().replace(/:\d+@/, '@').toLowerCase() : ''
    if (lid.endsWith('@lid') && pn.endsWith('@s.whatsapp.net')) setLidCache(lid, pn)
  }
}
conn.connectionUpdate = connectionUpdate.bind(global.conn)
conn.credsUpdate = saveCreds.bind(global.conn, true)
conn.ev.on('messages.upsert', conn.handler)
try { bindVistoEmoji(conn) } catch (e) { console.warn('[visto] bind:', e?.message || e) }
try { bindChatStyle(conn) } catch (e) { console.warn('[chat-style] bind:', e?.message || e) }
conn.ev.on('group-participants.update', conn.participantsUpdate)
conn.ev.on('groups.update', conn.groupsUpdate)
conn.ev.on('lid-mapping.update', conn.lidMappingUpdate)
conn.ev.on('connection.update', conn.connectionUpdate)
conn.ev.on('creds.update', conn.credsUpdate)
isInit = false
} catch (e) {
console.error('Error en reloadHandler:', e)
} finally {
global._reloading = false
}
return true
}
let rtU = join(process.cwd(), jadi)
if (!existsSync(rtU)) {
mkdirSync(rtU, { recursive: true })
}

global.rutaJadiBot = rtU
async function autoReconnectSubBots() {
  if (!global.MichiJadibts) return
  try {
    const targets = new Set()
    for (const sess of listRegisteredSessions(global.jadi)) {
      targets.add(path.resolve(process.cwd(), sess))
    }
    if (existsSync(global.rutaJadiBot)) {
      for (const entry of readdirSync(global.rutaJadiBot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const botPath = join(global.rutaJadiBot, entry.name)
        if (existsSync(join(botPath, 'creds.json'))) targets.add(path.resolve(botPath))
      }
    }
    const activePaths = new Set((global.conns || []).filter(s => s?.ws?.isOpen || s?.ws?.socket?.readyState === 1 || s?.ws?.readyState === 1).map(s => s._sessionPath).filter(Boolean))
    for (const botPath of targets) {
      if (activePaths.has(botPath)) continue
      MichiJadiBot({ pathMichiJadiBot: botPath, m: null, conn: global.conn, args: [], usedPrefix: '/', command: 'serbot', fromCommand: false }).catch(e => console.error('[SUB-BOT] Error reconectando:', e?.message || e))
      await delay(800)
    }
  } catch (e) {
    console.error('[SUB-BOT] Error en autoReconnectSubBots:', e?.message || e)
  }
}
setTimeout(() => { autoReconnectSubBots().catch(() => {}) }, 1500)

const pluginFolder = join(__dirname, '../plugins')
const pluginFilter = (filename) => /\.js$/.test(filename)
global.plugins = {}

function scanPluginFiles(dir = pluginFolder, base = '') {
  const found = []
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return found }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...scanPluginFiles(join(dir, entry.name), rel))
    else if (pluginFilter(entry.name)) found.push(rel)
  }
  return found
}

function sortPlugins() {
  global.plugins = Object.fromEntries(Object.entries(global.plugins).sort(([a], [b]) => a.localeCompare(b)))
}

async function loadPluginFile(relPath, cacheBust = false) {
  const abs = join(pluginFolder, relPath)
  if (!existsSync(abs)) { delete global.plugins[relPath]; global.__pluginsVersion = (global.__pluginsVersion || 0) + 1; return }
  try {
    const url = pathToFileURL(abs).href
    const mod = await import(cacheBust ? `${url}?update=${Date.now()}` : url)
    global.plugins[relPath] = normalizeOurinPlugin(mod)
    global.__pluginsVersion = (global.__pluginsVersion || 0) + 1
  } catch (e) {
    console.error(`Error al cargar plugin '${relPath}': ${e?.stack || e}`)
    delete global.plugins[relPath]
    global.__pluginsVersion = (global.__pluginsVersion || 0) + 1
  }
}

function wrapOurinHandler(ourinHandler) {
  return async function(m, ctx) {
    const conn = ctx.conn || this
    if (!m.prefix) m.prefix = ctx.usedPrefix || global.prefix?.toString?.()?.[0] || "."
    if (!m.command) m.command = ctx.command || ""
    if (!m.args) m.args = ctx.args || (ctx.text ? ctx.text.split(" ").filter(Boolean) : [])
    if (!m.pushName) m.pushName = m.pushName || m.name || conn.getName?.(m.sender)?.catch?.(()=>{}) || "Usuario"
    if (!m.sender) m.sender = m.sender || m.key?.participant || m.key?.remoteJid
    const sock = conn
    if (!sock.sendMedia) {
      sock.sendMedia = async (jid, url, _unused, m, opts = {}) => {
        const type = opts.type || "document"
        if (type === "audio") return sock.sendMessage(jid, { audio: { url }, mimetype: opts.mimetype || "audio/mpeg", fileName: opts.fileName, ptt: !!opts.ptt }, { quoted: m })
        if (type === "video") return sock.sendMessage(jid, { video: { url }, mimetype: opts.mimetype || "video/mp4", fileName: opts.fileName }, { quoted: m })
        if (type === "image") return sock.sendMessage(jid, { image: { url }, caption: opts.caption }, { quoted: m })
        return sock.sendMessage(jid, { document: { url }, mimetype: opts.mimetype, fileName: opts.fileName }, { quoted: m })
      }
    }
    if (!sock.sendPreview) sock.sendPreview = sock.sendMessage.bind(sock)
    return ourinHandler(m, { sock, ...ctx, text: ctx.text ?? m.text ?? "" })
  }
}
function normalizeOurinPlugin(mod) {
  if (mod && mod.config && typeof mod.handler === "function") {
    const cfg = mod.config
    const h = mod.handler
    h.command = [cfg.name, ...(cfg.alias || [])].filter(Boolean)
    h.help = [cfg.usage || cfg.name]
    h.tags = [cfg.category || "tools"]
    h.disabled = cfg.isEnabled === false
    if (cfg.isOwner) h.rowner = true
    if (cfg.isPremium) h.premium = true
    if (cfg.isGroup) h.group = true
    if (cfg.isPrivate) h.private = true
    const wrapped = wrapOurinHandler(h)
    Object.assign(wrapped, h)
    wrapped.command = h.command
    return wrapped
  }
  const base = mod?.default || mod
  if (base && base.config && typeof base.handler === "function") {
    return normalizeOurinPlugin(base)
  }
  return base
}
async function filesInit() {
const files = scanPluginFiles()
const batchSize = 24
for (let i = 0; i < files.length; i += batchSize) {
await Promise.all(files.slice(i, i + batchSize).map(relPath => loadPluginFile(relPath)))
}
sortPlugins()
}
await filesInit()
try { serialize() } catch (e) { console.error('re-serialize after filesInit failed', e) }
console.log(chalk.cyan(`[ ✿ ] Plugins cargados: ${Object.keys(global.plugins).length}`))

global.reload = async (_ev, filename) => {
try {
let rel = typeof filename === 'string' ? filename.replace(/\\/g, '/').replace(/^\.\//, '') : ''
if (rel) {
if (!pluginFilter(rel)) return
const existed = rel in global.plugins
const abs = join(pluginFolder, rel)
if (!existsSync(abs)) {
if (existed) conn.logger.warn(`deleted plugin - '${rel}'`)
delete global.plugins[rel]
sortPlugins()
return
}
conn.logger.info(`${existed ? 'updated' : 'new'} plugin - '${rel}'`)
await loadPluginFile(rel, true)
sortPlugins()
return
}
} catch (e) {
conn?.logger?.error?.(`error al recargar plugin: ${e?.message || e}`)
}
try {
const files = scanPluginFiles()
const before = Object.keys(global.plugins)
for (const relPath of files) if (!before.includes(relPath)) { conn.logger.info(`new plugin - '${relPath}'`); await loadPluginFile(relPath) }
for (const relPath of before) if (!files.includes(relPath)) { conn.logger.warn(`deleted plugin - '${relPath}'`); delete global.plugins[relPath] }
sortPlugins()
} catch (e) {
conn?.logger?.error?.(`error al reescanear plugins: ${e?.message || e}`)
}
}
Object.freeze(global.reload)
const reloadTimers = new Map()
function debouncedReload(ev, filename) {
const key = String(filename || '*')
clearTimeout(reloadTimers.get(key))
reloadTimers.set(key, setTimeout(() => {
reloadTimers.delete(key)
global.reload(ev, filename)
}, 250))
}
function watchPlugins(dir = pluginFolder) {
try {
watch(dir, { recursive: true }, debouncedReload)
} catch {
const walk = (d) => {
try { watch(d, (event, filename) => debouncedReload(event, filename ? path.relative(pluginFolder, join(d, String(filename))) : undefined)) } catch {}
for (const entry of readdirSync(d, { withFileTypes: true })) {
if (entry.isDirectory() && !entry.name.startsWith('.')) walk(join(d, entry.name))
}
}
walk(dir)
}
}
watchPlugins()
await global.reloadHandler()
startWebApi().catch((err) => console.error('[WEB-API] Error al iniciar:', err))
let handlerWatchTimer
try {
watch(join(__dirname, 'handler.js'), () => {
clearTimeout(handlerWatchTimer)
handlerWatchTimer = setTimeout(() => {
global.reloadHandler(false).catch(console.error)
}, 250)
})
} catch {}
rl.close()
async function _quickTest() {
const test = await Promise.all([
spawn('ffmpeg'),
spawn('ffprobe'),
spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_complex', 'color', '-frames:v', '1', '-f', 'webp', '-']),
spawn('convert'),
spawn('magick'),
spawn('gm'),
spawn('find', ['--version']),
].map((p) => {
return Promise.race([
new Promise((resolve) => {
p.on('close', (code) => {
resolve(code !== 127);
});
}),
new Promise((resolve) => {
p.on('error', (_) => resolve(false))
})])
}))
const [ffmpeg, ffprobe, ffmpegWebp, convert, magick, gm, find] = test;
const s = global.support = {ffmpeg, ffprobe, ffmpegWebp, convert, magick, gm, find};
Object.freeze(global.support);
}
setInterval(async () => {
  const baseDir = `./${jadi}/`;
  try {
    if (!existsSync(baseDir)) return;
    const subBots = await fs.promises.readdir(baseDir);
    const tmpExtensions = ['.bak', '.log', '.tmp', '.old']
    for (const bot of subBots) {
      const botPath = join(baseDir, bot);
      const stat = await fs.promises.stat(botPath).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const files = await fs.promises.readdir(botPath);
      for (const file of files) {
        if (tmpExtensions.some(ext => file.endsWith(ext))) {
          try { await fs.promises.unlink(join(botPath, file)) } catch {}
        }
      }
    }
  } catch {}
}, 10 * 60 * 1000)

setInterval(async () => {
const tmpDir = join(process.cwd(), 'tmp')
try {
const filenames = await fs.promises.readdir(tmpDir)
const now = Date.now()
for (const f of filenames) {
try {
const stat = await fs.promises.stat(join(tmpDir, f))
if (now - stat.mtimeMs > 300000) await fs.promises.unlink(join(tmpDir, f)).catch(() => {})
} catch {}}
} catch {}}, 120 * 1000)

setInterval(() => {
  if (!Array.isArray(global.conns)) return
  for (let i = global.conns.length - 1; i >= 0; i--) {
    const sock = global.conns[i]
    if (!sock) {
      global.conns.splice(i, 1)
      continue
    }
    const dead = !sock.ws || sock.ws.isClosed || (sock.ws.socket ? sock.ws.socket.readyState === 3 : sock.ws.readyState === 3)
    if (dead && !sock._reconnectPending) {
      if (sock._reconnect && sock.authState?.creds?.registered) {
        sock._reconnect().catch(() => {})
      } else if (!sock.user) {
        try { sock?.ev?.removeAllListeners() } catch {}
        try { sock?.ws?.close() } catch {}
        global.conns.splice(i, 1)
      }
    }
  }
}, 60000)
let healthCheckFailures = 0
setInterval(async () => {
    try {
        if (global.conn?.user?.id) {
            const state = global.conn.ws?.socket?.readyState ?? global.conn.ws?.readyState ?? (global.conn.ws?.isOpen ? 1 : global.conn.ws?.isClosed ? 3 : global.conn.ws?.isClosing ? 2 : 0)
            if (!global.conn.ws || state === 3 || state === 2) {
                healthCheckFailures++
                if (healthCheckFailures >= 5) {
                    console.log(chalk.bold.yellowBright(`\n⚠︎ Health check: WebSocket caído (${state}, ${healthCheckFailures} intentos). Reconectando...`))
                    healthCheckFailures = 0
                    await global.reloadHandler(true).catch(console.error)
                }
            } else {
                healthCheckFailures = 0
            }
        }
    } catch (e) {
        console.error('Error en health check:', e)
    }
}, 120000)

_quickTest().catch(console.error)
async function isValidPhoneNumber(number) {
try {
number = number.replace(/\s+/g, '')
if (number.startsWith('+521')) {
number = number.replace('+521', '+52')
} else if (number.startsWith('+52') && number[4] === '1') {
number = number.replace('+52 1', '+52')
}
const parsed = parsePhoneNumber(number)
return Boolean(parsed?.isValid?.() ?? parsed?.valid ?? parsed?.isPossible?.())
} catch {
return false
}}

async function joinChannels(sock) {
for (const value of Object.values(global.ch)) {
if (typeof value === 'string' && value.endsWith('@newsletter')) {
await sock.newsletterFollow(value).catch(() => {})
}}}
