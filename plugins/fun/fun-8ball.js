let handler = async (m, { args, text, usedPrefix, command }) => {
  if (!text) return m.reply(`🎄🎅 *Bola Mágica Navideña del Destino* 🎅🎄\n\nUsa el comando así:\n${usedPrefix}${command} ¿seré millonario?\n\nHaz tu pregunta y la magia de la Navidad responderá...`)

  await m.react('🎄')

  const pregunta = text.toLowerCase()
  let respuesta = Math.random() < 0.5 ? '🎄✨ Sí, la magia navideña lo confirma...' : '🌑🕸️ No, el destino dice que no en esta Navidad...'

  if (pregunta.includes('gay') || pregunta.includes('homo') || pregunta.includes('bisexual')) {
    respuesta = '🎅🕯️ Sí, las estrellas navideñas confirman tu camino...'
  } else if (pregunta.includes('hetero') || pregunta.includes('heterosexual')) {
    respuesta = '🕯️🎄 No, el frío destino niega ese camino...'
  }

  await m.reply(
`🎭 *Pregunta ritual:* ${text}
🎄🔮 *Respuesta del Oráculo:* ${respuesta}

🎅✨ *Shadow Garden te desea una mágica Navidad...*`
  )
}

handler.help = ['8ball <pregunta>']
handler.tags = ['fun']
handler.command = ['8ball', 'shadowball', 'naviball']

export default handler
