import { createHash } from 'crypto'

const SelloMistico = /\|?(.*)([.|] *?)([0-9]*)$/i

let handler = async function (m, { conn, text, usedPrefix, command }) {
  const who = m.mentionedJid?.[0] || (m.fromMe ? conn.user.jid : m.sender)
  const pp = await conn.profilePictureUrl(who, 'image').catch(() => 'https://raw.githubusercontent.com/Andresv27728/dtbs/main/shadow.jpg')
  const user = global.db.data.users[m.sender]
  const name2 = conn.getName(m.sender)

  if (user.registered) {
    return conn.sendMessage(m.chat, {
      replyButtons: {
        body: `『🎄』 Ya has sellado tu pacto sombrío en Navidad, ${name2}-kun...\n\n¿Deseas anular tu registro?\nUsa *${usedPrefix}unreg* para anularlo.`,
        buttons: [
          { id: `${usedPrefix}menu`, text: '🎄 Volver al Menú 🎅' },
          { id: `${usedPrefix}unreg`, text: '❄️ Anular Registro 🎁' }
        ]
      }
    }, { quoted: m })
  }

  if (!SelloMistico.test(text)) {
    return m.reply(`『🎄⚠️』 El comando de registro debe incluir nombre y edad...\n\n✧ Formato correcto: *${usedPrefix + command} nombre.edad*\n✧ Ejemplo: *${usedPrefix + command} ${name2}.18*`)
  }

  let [_, name, __, age] = text.match(SelloMistico)
  age = parseInt(age)

  if (age > 60) {
    return m.reply("『🎄』 ¿Acaso eres Santa Claus? XD\n\nNo puedes registrarte con más de 60 años.")
  }
  if (age >= 1 && age <= 5) {
    return m.reply("『🎄』 Los niños pequeños no deberían registrarse solos.\n\nNo puedes registrarte con menos de 6 años.")
  }
  if (isNaN(age) || age < 6) {
    return m.reply("『🎄』 Edad inválida. Debes colocar un número mayor a 5.")
  }

  user.name = `${name}⋆🎄Shadow🎅⋆`
  user.age = age
  user.regTime = +new Date()
  user.registered = true

  const sn = createHash('md5').update(m.sender).digest('hex').slice(0, 20)

  const certificadoPacto = `
╭─「 🎄 Registro Navideño • Shadow Garden 🎅 」─╮
│ ✧ *Usuario:* ${name}
│ ✧ *Edad:* ${age} años
│ ✧ *Código Único:* ${sn}
│
├─ Mensaje Navideño:
│ 🕯️ Ahora puedes usar todos los comandos del bot.
│ 🎅 Si deseas ver tu perfil, usa *.profile*
│
╰─「 🎄 Shadow Garden Navidad 🎅 」─╯
`.trim()

  await m.react('🎄')

  await conn.sendMessage(m.chat, {
    replyButtons: {
      header: { image: { url: pp } },
      body: certificadoPacto,
      buttons: [
        { id: `${usedPrefix}menu`, text: '🎄 Menú Navideño 🎅' },
        { id: `${usedPrefix}profile ${m.sender}`, text: '👤 Perfil de Usuario ❄️' }
      ]
    }
  }, { quoted: m })

  await conn.sendMessage(m.chat, {
    document: { url: 'https://files.catbox.moe/zbyywc.jpg' },
    mimetype: 'application/pdf',
    fileName: '🎄 Pacto Shadow Navidad 🎅',
    caption: '『📜🎄』 Tu registro navideño en Shadow Garden ha sido completado con éxito...'
  }, { quoted: m })
}

handler.help = ['reg']
handler.tags = ['rg']
handler.command = ['verify', 'verificar', 'reg', 'register', 'registrar']

export default handler
