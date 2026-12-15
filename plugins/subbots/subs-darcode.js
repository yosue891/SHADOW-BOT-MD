import { makeCacheableSignalKeyStore, fetchLatestBaileysVersion, Browsers } from "@whiskeysockets/baileys"
import fs from "fs"
import path from "path"
import pino from 'pino'
import { makeWASocket } from '../../lib/simple.js'
import { createKV, useSQLiteAuthState, clearSQLiteSession } from '../../lib/sqlite-db.js'

const dbSubbots = createKV('subbots')

const ShadowJBOptions = {}
const newsletterJid = '120363403739366547@newsletter'
const newsletterName = '👑 SHADOW-BOT-MD| ᴄʜᴀɴɴᴇʟ-ʙᴏᴛ 🌌'

let handler = async (m, { conn, args, usedPrefix, command, isOwner }) => {
    let who
    if (m.mentionedJid && m.mentionedJid[0]) {
        who = m.mentionedJid[0]
    } else if (args[0] && args[0].match(/^\d+$/)) {
        who = args[0].replace(/[^0-9]/g, '') + '@s.whatsapp.net'
    } else {
        return conn.reply(m.chat, `*❌ Falta el usuario.*\n\n> *Debe mencionar o ingresar el número de teléfono* del usuario al que se le enviará el código.`, m);
    }

    let id = `${who.split`@`[0]}`
    let pathShadowJadiBot = path.join(`./jadibot-sessions/`, id)

    ShadowJBOptions.pathShadowJadiBot = pathShadowJadiBot
    ShadowJBOptions.m = m
    ShadowJBOptions.conn = conn
    ShadowJBOptions.args = args
    ShadowJBOptions.usedPrefix = usedPrefix
    ShadowJBOptions.command = command
    ShadowJBOptions.userToSendCode = who

    await ShadowJadiBot(ShadowJBOptions)
}

handler.help = ['darcode <@user|number>']
handler.tags = ['owner']
handler.command = ['darcode']
export default handler

export async function ShadowJadiBot(options) {
    let { pathShadowJadiBot, m, conn, args, usedPrefix, command, userToSendCode } = options
    let userJid = userToSendCode

    if (!fs.existsSync(pathShadowJadiBot)){
        fs.mkdirSync(pathShadowJadiBot, { recursive: true })
    }

    clearSQLiteSession(pathShadowJadiBot)
    const pathCreds = path.join(pathShadowJadiBot, "creds.json")
    if (fs.existsSync(pathCreds)) {
        fs.unlinkSync(pathCreds)
    }

    const rcanal = {
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
            newsletterJid,
            newsletterName,
            serverMessageId: -1
        }
    }

    let { version } = await fetchLatestBaileysVersion()
    const { state, saveCreds } = await useSQLiteAuthState(pathShadowJadiBot)

    const connectionOptions = {
        logger: pino({ level: "fatal" }),
        printQRInTerminal: false,
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({level: 'silent'})) },
        browser: (typeof Browsers?.ubuntu === 'function' ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4']),
        version: version,
        generateHighQualityLinkPreview: true
    }

    let sock = makeWASocket(connectionOptions)

    async function connectionUpdate(update) {
        const { connection, lastDisconnect, qr } = update

        if (qr) {
            try {
                let phoneNumber = String(userJid.split('@')[0] || '').replace(/\D/g, '')
                for (let w = 0; w < 20 && !(sock.ws?.isOpen || sock.ws?.socket?.readyState === 1 || sock.ws?.readyState === 1); w++) await new Promise(r => setTimeout(r, 250))
                let rawCode = await sock.requestPairingCode(phoneNumber)
                let formattedCode = rawCode.match(/.{1,4}/g)?.join("-")

                const pairingCodeMessage = `*🔑 Código de Vinculación de Sub-Bot*\n\n> *Hola, ${phoneNumber}.* El dueño del bot te ha generado un código para vincular tu Sub-Bot.\n\n*Código:* \`\`\`${formattedCode}\`\`\``

                await conn.sendMessage(userJid, {
                    text: pairingCodeMessage.trim(),
                    contextInfo: { ...rcanal }
                }, { ephemeralExpiration: 60 * 60 * 24 * 7 })

                await conn.reply(m.chat, `✅ *Código enviado exitosamente* al usuario: @${phoneNumber}.\n\n> *El código se envió al privado del usuario*`, m, {
                    mentions: [userJid],
                    contextInfo: { ...rcanal }
                })

            } catch (e) {
                console.error('Error al generar o enviar código:', e)
            }
        }

        if (connection === 'open') {
            dbSubbots.put(`subbot_registered_${userJid}`, { jid: userJid, time: Date.now() })
        }

        if (connection === 'close') {
            const reason = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.output?.payload?.statusCode
            if (reason === 401 || reason === 405) {
                clearSQLiteSession(pathShadowJadiBot)
                if (fs.existsSync(pathShadowJadiBot)) {
                    fs.rmSync(pathShadowJadiBot, { recursive: true, force: true })
                }
            }
        }
    }

    sock.connectionUpdate = connectionUpdate.bind(sock)
    sock.credsUpdate = saveCreds.bind(sock, true)
    sock.ev.on("connection.update", sock.connectionUpdate)
    sock.ev.on("creds.update", sock.credsUpdate)
}
