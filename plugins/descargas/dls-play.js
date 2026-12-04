import { searchYouTube } from "../../lib/youtube-search.js"
import { downloadYouTube } from "../../lib/apiowo.js"

const DIXHUB_YTDL_URL = "https://dixhub.one/v1/ytdl"
const DIXHUB_API_KEY = "dix_4jqvfkj1g3c9"

function cleanName(name) {
  const cleaned = String(name || "audio").replace(/[^\w\s._-]/gi, "").trim()
  return (cleaned || "audio").substring(0, 70)
}

function fixDownloadUrl(url) {
  if (!url || typeof url !== 'string') return url
  return url.replace(/dixhun\.one/gi, 'dixhub.one')
}

function formatViews(n) {
  if (!n) return "0"
  const num = Number(n)
  if (isNaN(num)) return String(n)
  if (num >= 1e9) return (num / 1e9).toFixed(1) + "B"
  if (num >= 1e6) return (num / 1e6).toFixed(1) + "M"
  if (num >= 1e3) return (num / 1e3).toFixed(1) + "K"
  return num.toString()
}

function isYouTubeUrl(url) {
  return /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\//i.test(url)
}

function extractVideoId(url) {
  const match = String(url || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/))([a-zA-Z0-9_-]{11})/i)
  return match?.[1] || null
}

function parsePlayInput(text, fullText, command, usedPrefix) {
  let raw = (text || "").trim()
  if (!raw) {
    const prefixRegex = new RegExp(`^${usedPrefix || "\\."}${command}\\s*`, "i")
    raw = fullText.replace(prefixRegex, "").trim()
  }

  let isVideo = command === "play2" || command === "playvideo"

  const prefixMatch = raw.match(/^(mp3|audio|mp4|video)\s+(.*)$/i)
  if (prefixMatch) {
    const type = prefixMatch[1].toLowerCase()
    if (type === "mp4" || type === "video") isVideo = true
    if (type === "mp3" || type === "audio") isVideo = false
    raw = (prefixMatch[2] || "").trim()
  } else if (/^(mp3|audio|mp4|video)$/i.test(raw)) {
    raw = ""
  }

  return {
    query: raw,
    format: isVideo ? "video" : "audio"
  }
}

async function fetchDixYtdl(url, format = "audio") {
  try {
    const type = format === "video" || format === "mp4" ? "mp4" : "mp3"
    const params = new URLSearchParams({
      url,
      type
    })

    const res = await fetch(`${DIXHUB_YTDL_URL}?${params.toString()}`, {
      method: "GET",
      headers: {
        "x-api-key": DIXHUB_API_KEY,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json"
      },
      signal: AbortSignal.timeout(45000)
    })

    if (!res.ok) {
      console.warn(`[DIXHUB PLAY] HTTP status ${res.status}: ${res.statusText}`)
      return null
    }

    const json = await res.json()
    if (json?.success && json?.data?.downloadURL) {
      const d = json.data
      const videoId = d.videoId || extractVideoId(url)
      const downloadUrl = fixDownloadUrl(d.downloadURL)
      return {
        download: downloadUrl,
        download_url: downloadUrl,
        url: downloadUrl,
        title: cleanName(d.title || (type === "mp4" ? "video" : "audio")),
        thumbnail: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "",
        videoId: videoId || "",
        quality: type === "mp4" ? "720p" : "320kbps",
        mimetype: type === "mp4" ? "video/mp4" : "audio/mpeg"
      }
    }
  } catch (err) {
    console.warn("[DIXHUB PLAY ERROR]:", err?.message || err)
  }
  return null
}

const handler = async (m, { conn, text, usedPrefix, command }) => {
  try {
    const fullText = (m.text || "").trim()
    const { query, format } = parsePlayInput(text, fullText, command, usedPrefix)

    if (!query) {
      return m.reply(
        `🎵 *ᴘʟᴀʏ — SHADOW GARDEN* 🎵\n\n` +
        `> Ingresa el título de una canción o un enlace de YouTube para descargar.\n\n` +
        `*Ejemplos de búsqueda:*\n` +
        `• *${usedPrefix}play* Ghostbusters _(descarga audio MP3)_\n` +
        `• *${usedPrefix}play2* Ghostbusters _(descarga video MP4)_\n` +
        `• *${usedPrefix}play* https://youtu.be/xxxx\n` +
        `• *${usedPrefix}play2* https://youtu.be/xxxx\n\n` +
        `⚡ _Descargas rápidas impulsadas por:_ \`DixHub API\` 🚀`
      )
    }

    try { await m.react(format === "video" ? "🎬" : "🎵") } catch {}

    // 1. Realizar búsqueda con yt-search (o resolver enlace directo)
    let video = null
    const isDirectLink = isYouTubeUrl(query)

    if (isDirectLink) {
      const videoId = extractVideoId(query)
      const searchRes = await searchYouTube(query)
      if (searchRes?.videos?.length) {
        video = searchRes.videos[0]
      } else {
        video = {
          id: videoId || "video",
          videoId: videoId || "video",
          title: `YouTube ${format === "video" ? "Video" : "Audio"}`,
          author: { name: "YouTube" },
          timestamp: "Desconocida",
          views: "0",
          ago: "",
          url: query,
          thumbnail: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ""
        }
      }
    } else {
      const searchRes = await searchYouTube(query)
      if (searchRes?.videos?.length) {
        video = searchRes.videos[0]
      }
    }

    if (!video || !video.url) {
      try { await m.react("❌") } catch {}
      return m.reply(
        `❌ No se encontró ningún video para: *${query}*\n\n` +
        `> Verifica el título o intenta enviando el enlace directo de YouTube.`
      )
    }

    const title = video.title || "Desconocido"
    const authorName = video.author?.name || "Desconocido"
    const duration = video.timestamp || "Desconocida"
    const views = formatViews(video.views)
    const ago = video.ago || ""
    const url = video.url
    const thumbnailUrl = video.thumbnail

    let info = `🎵 *SHADOW GARDEN • ${format === "video" ? "VIDEO (MP4)" : "AUDIO (MP3)"}* 🎵\n\n`
    info += `📌 *Título:* ${title}\n`
    info += `👤 *Canal:* ${authorName}\n`
    info += `⏱️ *Duración:* ${duration}\n`
    info += `👀 *Vistas:* ${views}\n`
    if (ago) info += `📅 *Subido:* ${ago}\n`
    info += `🔗 *Enlace:* ${url}\n\n`
    info += `⏳ _Enviando ${format === "video" ? "video" : "audio"}, por favor espera..._`

    let jpegThumbnail = null
    if (thumbnailUrl) {
      try {
        const thumbRes = await fetch(thumbnailUrl, { signal: AbortSignal.timeout(6000) })
        if (thumbRes.ok) {
          jpegThumbnail = Buffer.from(await thumbRes.arrayBuffer())
        }
      } catch (errThumb) {
        console.warn("[PLAY] Error obteniendo miniatura:", errThumb?.message)
      }
    }

    let sentInfo = false
    if (jpegThumbnail) {
      try {
        await conn.sendMessage(
          m.chat,
          {
            image: jpegThumbnail,
            caption: info,
            footer: "🎵 SHADOW GARDEN • PLAY 🎵"
          },
          { quoted: m }
        )
        sentInfo = true
      } catch (errImg) {
        console.warn("[PLAY] No se pudo enviar imagen preview, pasando a texto:", errImg?.message)
      }
    }

    if (!sentInfo) {
      try {
        await conn.sendMessage(m.chat, { text: info }, { quoted: m })
      } catch {
        await m.reply(info)
      }
    }

    // 2. Procesar la descarga con DixHub /v1/ytdl (con fallback a downloadYouTube)
    let dlRes = await fetchDixYtdl(url, format)
    if (!dlRes) {
      try {
        dlRes = await downloadYouTube(url, format)
      } catch (errDl) {
        console.warn("[PLAY] Fallback de descarga falló:", errDl?.message)
      }
    }

    const rawDownloadUrl = dlRes?.download || dlRes?.download_url || dlRes?.url
    const downloadUrl = fixDownloadUrl(rawDownloadUrl)
    if (!downloadUrl) {
      throw new Error("No se pudo obtener el enlace de descarga.")
    }

    const fileTitle = cleanName(dlRes.title || title)

    if (format === "video") {
      try {
        await conn.sendMessage(
          m.chat,
          {
            video: { url: downloadUrl },
            mimetype: "video/mp4",
            fileName: `${fileTitle}.mp4`
          },
          { quoted: m }
        )
      } catch (sendErr) {
        console.warn("[PLAY VIDEO] Envío directo por URL falló, reintentando con buffer:", sendErr?.message)
        const r = await fetch(downloadUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await r.arrayBuffer())
        await conn.sendMessage(
          m.chat,
          {
            video: buf,
            mimetype: "video/mp4",
            fileName: `${fileTitle}.mp4`
          },
          { quoted: m }
        )
      }
    } else {
      try {
        await conn.sendMessage(
          m.chat,
          {
            audio: { url: downloadUrl },
            mimetype: "audio/mpeg",
            fileName: `${fileTitle}.mp3`,
            ptt: false
          },
          { quoted: m }
        )
      } catch (sendErr) {
        console.warn("[PLAY AUDIO] Envío directo por URL falló, reintentando con buffer:", sendErr?.message)
        const r = await fetch(downloadUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await r.arrayBuffer())
        await conn.sendMessage(
          m.chat,
          {
            audio: buf,
            mimetype: "audio/mpeg",
            fileName: `${fileTitle}.mp3`,
            ptt: false
          },
          { quoted: m }
        )
      }
    }

    try { await m.react("✅") } catch {}
  } catch (e) {
    console.error("[PLAY error]", e)
    const errDetail = e?.message || String(e)
    try {
      await m.reply(`❌ Error en play: ${errDetail}`)
    } catch {
      await conn.sendMessage(m.chat, { text: `❌ Error en play: ${errDetail}` })
    }
    try { await m.react("❌") } catch {}
  }
}

handler.help = ["play <cancion>", "play2 <cancion>"]
handler.tags = ["descargas"]
handler.command = ["play", "play2", "playaudio", "playvideo", "ytaudio"]
handler.register = false

export default handler
