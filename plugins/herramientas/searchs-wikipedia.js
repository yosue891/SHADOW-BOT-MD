const DIX_KEY = 'dix_4jqvfkj1g3c9'
const DIX_WIKI_URL = 'https://dix.lat/v1/wikipedia'

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text) {
    return m.reply(
      `🌐 *[ WIKIPEDIA • BÚSQUEDA ]*\n\n` +
      `Por favor, ingresa el término o tema que deseas consultar en Wikipedia.\n\n` +
      `*Ejemplo:* ${usedPrefix + command} Albert Einstein`
    )
  }

  await m.react('📚')

  try {
    const apiUrl = `${DIX_WIKI_URL}?${new URLSearchParams({ q: text.trim() })}`
    const res = await fetch(apiUrl, {
      headers: {
        'x-api-key': DIX_KEY,
        accept: 'application/json'
      }
    })

    const data = await res.json().catch(() => null)

    if (!data?.success || !data?.data) {
      await m.react('❌')
      const msgError = data?.error?.message || 'No se encontró ningún artículo en Wikipedia para esa búsqueda.'
      return m.reply(`❌ *Wikipedia:* ${msgError}`)
    }

    const { title, answer, sources } = data.data
    const mainSource = sources?.[0]
    const wikiUrl = mainSource?.url || `https://es.wikipedia.org/wiki/${encodeURIComponent(title || text)}`

    let textoRespuesta =
      `📚 *[ WIKIPEDIA • ENCICLOPEDIA LIBRE ]* 📚\n\n` +
      `📌 *Título:* *${title || text}*\n` +
      `🔗 *Enlace:* ${wikiUrl}\n\n` +
      `📖 *Contenido:*\n${(answer || mainSource?.content || 'Sin resumen disponible.').trim()}\n\n`

    if (Array.isArray(sources) && sources.length > 1) {
      textoRespuesta += `📑 *Otras referencias / Fuentes:*\n`
      sources.slice(1, 4).forEach((s, idx) => {
        textoRespuesta += `> ${idx + 1}. *${s.title}* › ${s.url}\n`
      })
      textoRespuesta += '\n'
    }

    textoRespuesta += `> ⚡ *Consultado vía Dix System*`

    const rcanal = global.rcanal || {}
    await conn.sendMessage(m.chat, { text: textoRespuesta.trim(), ...rcanal }, { quoted: m })
    await m.react('✅')

  } catch (error) {
    console.error('[WIKIPEDIA ERROR]:', error)
    await m.react('❌')
    return m.reply(
      `⚠️ *Ocurrió un error al consultar Wikipedia:*\n` +
      `> ${error.message || error}`
    )
  }
}

handler.help = ['wikipedia <texto>', 'wiki <texto>']
handler.tags = ['search', 'herramientas']
handler.command = /^(wiki|wikipedia|wikisearch)$/i
handler.register = true

export default handler
