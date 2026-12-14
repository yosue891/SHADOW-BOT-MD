import { renderReinoSombrasVideo } from '../../lib/reino-sombras.js'

async function getAvatarBuffer(conn, jid) {
  try {
    const url = await conn.profilePictureUrl(jid, 'image')
    if (!url) return null
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    return Buffer.from(await res.arrayBuffer())
  } catch {
    return null
  }
}

let handler = async (m, { conn, usedPrefix, command }) => {
  try {
    await m.react('🌑')
    await conn.sendPresenceUpdate('composing', m.chat).catch(() => {})

    const avatarBuffer = await getAvatarBuffer(conn, m.sender)
    const video = await renderReinoSombrasVideo({ avatarBuffer })

    await conn.sendMessage(m.chat, {
      video,
      gifPlayback: true,
      caption: '🌑 *Bienvenido al Reino de las Sombras*\n✦ El espadazo reveló tu forma verdadera.'
    }, { quoted: m })

    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(
      m.chat,
      `⚠︎ No se pudo crear el vídeo de *${usedPrefix + command}*.\n> ${e?.message || e}`,
      m
    )
  }
}

handler.help = ['prueba']
handler.tags = ['fun']
handler.command = ['prueba']

export default handler
