let handlerUnreg = async (m, { conn }) => {
  const user = global.db.data.users[m.sender]
  const pp = await conn.profilePictureUrl(m.sender, 'image').catch(() => 'https://raw.githubusercontent.com/Andresv27728/dtbs/main/shadow.jpg')

  if (!user.registered) {
    return m.reply('『🎄⚠️』 No tienes ningún registro activo en el bot...')
  }

  await m.react('❄️')

  user.registered = false
  user.name = ''
  user.age = 0

  await conn.sendMessage(m.chat, {
    text: `『🎄❄️』 Tu registro ha sido anulado...\n\n🎅 Tus datos han sido eliminados del registro navideño.`
  }, { quoted: m })

  await conn.sendMessage(m.chat, {
    document: { url: 'https://files.catbox.moe/4vjomv.jpg' },
    mimetype: 'application/pdf',
    fileName: '🎄 Registro Anulado 🎅',
    caption: '『📜❄️』 El registro ha sido eliminado correctamente...'
  }, { quoted: m })
}

handlerUnreg.help = ['unreg']
handlerUnreg.tags = ['rg']
handlerUnreg.command = ['unreg', 'borrarregistro', 'delreg']

export default handlerUnreg
