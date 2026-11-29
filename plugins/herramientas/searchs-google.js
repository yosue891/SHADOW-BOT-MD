const DIX_KEY = 'dix_4jqvfkj1g3c9'
const DIX_GOO_URL = 'https://dix.lat/v1/gooimagen'

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text) {
    return m.reply(
      `🌐 *[ GOOGLE IMÁGENES • BÚSQUEDA ]* 🌐\n\n` +
      `Por favor, proporciona el término o lo que deseas buscar en Google.\n\n` +
      `*Ejemplo:* ${usedPrefix + command} Gatos`
    )
  }

  await m.react('🔍')

  try {
    const apiUrl = `${DIX_GOO_URL}?${new URLSearchParams({ q: text.trim() })}`
    const res = await fetch(apiUrl, {
      headers: {
        'x-api-key': DIX_KEY,
        accept: 'application/json'
      }
    })

    const data = await res.json().catch(() => null)

    if (!data?.success || !Array.isArray(data?.data?.results) || !data.data.results.length) {
      await m.react('❌')
      const msgErr = data?.error?.message || `No se encontraron imágenes para "${text}".`
      return m.reply(`ꕥ ${msgErr}`)
    }

    const results = data.data.results

    let sent = false

    // Intentar enviar la imagen descargando el buffer (más seguro ante bloqueos CDN de WhatsApp)
    for (let i = 0; i < Math.min(results.length, 5); i++) {
      const item = results[i]
      if (!item?.url) continue

      try {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 10000)

        const imgRes = await fetch(item.url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
          }
        })
        clearTimeout(timeout)

        if (!imgRes.ok) continue
        const imgBuffer = Buffer.from(await imgRes.arrayBuffer())
        if (imgBuffer.length < 500) continue

        const caption =
          `🌐 *[ GOOGLE IMAGEN • BÚSQUEDA ]* 🌐\n\n` +
          `📌 *Título:* *${item.title || text}*\n` +
          (item.width && item.height ? `📐 *Dimensiones:* ${item.width}x${item.height}\n` : '') +
          `🔍 *Búsqueda:* ${text}\n` +
          `🔗 *Enlace:* ${item.url}\n\n` +
          `> ⚡ *Búsqueda vía Dix System*`

        await conn.sendMessage(
          m.chat,
          { image: imgBuffer, caption: caption.trim() },
          { quoted: m }
        )
        sent = true
        break
      } catch (errImg) {
        console.warn(`[google] Error descargando imagen candidata ${i + 1}:`, errImg?.message)
      }
    }

    // Fallback: si ninguna descarga directa de buffer funcionó, enviar la primera URL directamente a Baileys
    if (!sent) {
      const item = results[0]
      const caption =
        `🌐 *[ GOOGLE IMAGEN • BÚSQUEDA ]* 🌐\n\n` +
        `📌 *Título:* *${item.title || text}*\n` +
        `🔍 *Búsqueda:* ${text}\n` +
        `🔗 *Enlace:* ${item.url}\n\n` +
        `> ⚡ *Búsqueda vía Dix System*`

      await conn.sendMessage(
        m.chat,
        { image: { url: item.url }, caption: caption.trim() },
        { quoted: m }
      )
      sent = true
    }

    await m.react('✅')

  } catch (error) {
    console.error('[GOOGLE IMAGEN ERROR]:', error)
    await m.react('❌')
    return m.reply(
      `⚠︎ Se ha producido un problema al consultar Google:\n> ${error.message || error}`
    )
  }
}

handler.help = ['google <búsqueda>', 'gimage <búsqueda>', 'search <búsqueda>']
handler.tags = ['search', 'herramientas']
handler.command = ['search', 'google', 'gimage', 'gooimagen']

export default handler
