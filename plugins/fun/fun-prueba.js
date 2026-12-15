import { renderWelcomeCard } from '../../lib/welcome-card.js'

let handler = async (m, { conn, usedPrefix, command }) => {
  try {
    await m.react('🌑')
    const who = m.sender
    let profileUrl = null
    try { profileUrl = await conn.profilePictureUrl(who, 'image') } catch {}
    let groupUrl = null
    if (m.isGroup) {
      try { groupUrl = await conn.profilePictureUrl(m.chat, 'image') } catch {}
    }
    const meta = m.isGroup ? await conn.groupMetadata(m.chat).catch(() => ({})) : {}
    const buf = await renderWelcomeCard({
      groupUrl,
      artUrl: 'https://u.pone.rs/glqjtzaj.jpg',
      backgroundUrl: 'https://u.pone.rs/glqjtzaj.jpg',
      avatarUrl: profileUrl,
      title: 'Bienvenido',
      username: m.pushName || who.split('@')[0],
      groupName: meta?.subject || 'Shadow Garden',
      footerLine: `#${meta?.participants?.length || 1}`
    })
    await conn.sendMessage(m.chat, { image: buf, caption: '🌑 *Bienvenido al Reino de las Sombras*' }, { quoted: m })
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, `⚠︎ No se pudo crear la tarjeta de *${usedPrefix + command}*.\n> ${e?.message || e}`, m)
  }
}

handler.help = ['prueba']
handler.tags = ['fun']
handler.command = ['prueba']

export default handler
