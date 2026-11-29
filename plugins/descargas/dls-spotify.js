import { downloadYouTube } from '../../lib/apiowo.js'

const DIX_KEY = 'dix_4jqvfkj1g3c9'
const DIX_SEARCH_URL = 'https://dix.lat/v1/s/spotify'
const DIX_DL_URL = 'https://dix.lat/v1/d/spotify'

async function fetchDixSpotify(text) {
  const isUrl = /^https?:\/\/(open\.)?spotify\.com\//i.test(text.trim())
  let trackUrl = text.trim()
  let meta = null

  if (!isUrl) {
    const sUrl = `${DIX_SEARCH_URL}?${new URLSearchParams({ q: text })}`
    const sRes = await fetch(sUrl, {
      headers: {
        'x-api-key': DIX_KEY,
        accept: 'application/json'
      }
    })
    const sJson = await sRes.json().catch(() => null)
    const results = sJson?.data?.results
    if (!results || !results.length) {
      throw new Error('No se encontraron resultados en Spotify para esa búsqueda.')
    }
    meta = results[0]
    trackUrl = meta.link
  }

  const dUrl = `${DIX_DL_URL}?${new URLSearchParams({ url: trackUrl })}`
  const dRes = await fetch(dUrl, {
    headers: {
      'x-api-key': DIX_KEY,
      accept: 'application/json'
    }
  })
  const dJson = await dRes.json().catch(() => null)

  if (!dJson?.success || !dJson?.data?.downloadURL) {
    throw new Error(dJson?.error?.message || 'No se pudo obtener el enlace de descarga de Spotify.')
  }

  const dlData = dJson.data

  return {
    title: dlData.title || meta?.title || 'Spotify Audio',
    artist: dlData.artist || meta?.artist || 'Desconocido',
    album: meta?.album || null,
    duration: meta?.duration || (dlData.duration_seconds ? `${Math.floor(dlData.duration_seconds / 60)}:${String(dlData.duration_seconds % 60).padStart(2, '0')}` : null),
    durationSeconds: dlData.duration_seconds || meta?.duration_seconds || null,
    quality: '320kbps',
    thumbnail: dlData.image || meta?.image || null,
    downloadUrl: dlData.downloadURL,
    mimeType: 'audio/mpeg'
  }
}

const apisRespaldo = [
  {
    url: 'https://deliriodevs.com/api/spotify',
    param: 'q',
    extractor: (data) => ({
      title: data?.data?.title || data?.title,
      artist: data?.data?.artist || data?.artist || 'Desconocido',
      album: null,
      durationSeconds: null,
      quality: '320kbps',
      thumbnail: data?.data?.image || data?.thumbnail,
      downloadUrl: data?.data?.url || data?.url || data?.data?.download,
      mimeType: 'audio/mpeg'
    })
  },
  {
    url: 'https://api.vreden.web.id/api/spotify',
    param: 'url',
    extractor: (data) => ({
      title: data?.result?.title || data?.result?.metadata?.title,
      artist: data?.result?.artists || 'Desconocido',
      album: null,
      durationSeconds: null,
      quality: '320kbps',
      thumbnail: data?.result?.cover || data?.result?.metadata?.cover,
      downloadUrl: data?.result?.music || data?.result?.downloadUrl,
      mimeType: 'audio/mpeg'
    })
  }
]

async function fetchSpotify(text) {
  let primaryErr

  try {
    return await fetchDixSpotify(text)
  } catch (err) {
    primaryErr = err
    console.log('[spotify] Dix API falló, probando respaldos:', err.message)
  }

  for (const api of apisRespaldo) {
    try {
      const u = `${api.url}?${new URLSearchParams({ [api.param]: text })}`
      const res = await fetch(u, { headers: { accept: 'application/json' } })
      const data = await res.json().catch(() => null)
      if (data) {
        const extracted = api.extractor(data)
        if (extracted?.downloadUrl) return extracted
      }
    } catch {}
  }

  try {
    const ytRes = await downloadYouTube(text, 'audio')
    if (ytRes?.downloadUrl || ytRes?.buffer) {
      return {
        title: ytRes.title || text,
        artist: 'Spotify',
        album: null,
        durationSeconds: null,
        quality: '320kbps',
        thumbnail: ytRes.thumbnail || null,
        downloadUrl: ytRes.downloadUrl,
        buffer: ytRes.buffer,
        mimeType: 'audio/mpeg'
      }
    }
  } catch {}

  throw primaryErr
}

async function sendAudio(conn, m, data) {
  const audio = {
    ptt: false,
    fileName: `${data.title || 'cancion'}.mp3`,
    mimetype: data.mimeType || 'audio/mpeg'
  }

  if (data.buffer && Buffer.isBuffer(data.buffer)) {
    return await conn.sendMessage(m.chat, { audio: data.buffer, ...audio }, { quoted: m })
  }

  try {
    await conn.sendMessage(
      m.chat,
      { audio: { url: data.downloadUrl }, ...audio },
      { quoted: m }
    )
  } catch {
    const res = await fetch(data.downloadUrl)
    const arrayBuf = await res.arrayBuffer()
    await conn.sendMessage(
      m.chat,
      { audio: Buffer.from(arrayBuf), ...audio },
      { quoted: m }
    )
  }
}

let handler = async (m, { conn, command, text, usedPrefix }) => {
  if (!text) return m.reply('🎄❄️ Ingresa el nombre o enlace de Spotify para descargar tu música navideña.')

  await m.react('🎄')

  let stage = 'consulta a la API'

  try {
    const data = await fetchSpotify(text)

    const downloadUrl = data.downloadUrl || data.buffer
    if (!downloadUrl) {
      await m.react('❌')
      return m.reply('❄️ No se pudo obtener la música.')
    }

    const duracion = data.durationSeconds 
      ? Math.floor(data.durationSeconds / 60) + ':' + String(data.durationSeconds % 60).padStart(2, '0') 
      : (data.duration || 'Desconocida')

    const info = `🎄 Descargando melodía navideña... *${data.title || 'Sin título'}* 🎅\n\n` +
                 (data.artist ? `> 🎤 Artista › *${data.artist}*\n` : '') +
                 (data.album ? `> 💿 Álbum › *${data.album}*\n` : '') +
                 `> ⏳ Duración › *${duracion}*\n` +
                 `> ❄️ Calidad › *${data.quality || '320kbps'}*\n` +
                 `> 🎁 Fuente › *${text}*`

    stage = 'envío de la portada'

    if (data.thumbnail) {
      try {
        await conn.sendMessage(m.chat, { image: { url: data.thumbnail }, caption: info }, { quoted: m })
      } catch (e) {
        console.log('[spotify] portada:', e.message || e)
        await conn.sendMessage(m.chat, { text: info }, { quoted: m })
      }
    } else {
      await conn.sendMessage(m.chat, { text: info }, { quoted: m })
    }

    stage = 'envío del audio'

    await sendAudio(conn, m, data)

    await m.react('✅')

  } catch (e) {
    console.log(`[spotify] ERROR (${stage}):`, e.message || e)
    await m.react('❌')
    await m.reply(
      `🕷 Ocurrió un error al procesar tu solicitud.\n\n🜸 Etapa: ${stage}\n🜸 Detalles: ${String(e.message || e).slice(0, 300)}`
    )
  }
}

handler.help = ['spotify *<nombre|url>*']
handler.tags = ['downloader']
handler.command = /^(spotify|spdl)$/i
handler.register = true

export default handler
