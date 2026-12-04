import { firstYouTubeResult } from "../../lib/youtube-search.js"
import { downloadYouTube } from "../../lib/apiowo.js"

const DIXHUB_YTDL_URL = "https://dixhub.one/v1/ytdl"
const DIXHUB_API_KEY = "dix_4jqvfkj1g3c9"

function cleanName(name) {
  return String(name || "Shadow_File").replace(/[^\w\s-_.]/gi, "").substring(0, 50)
}

function fixDownloadUrl(url) {
  if (!url || typeof url !== 'string') return url
  return url.replace(/dixhun\.one/gi, 'dixhub.one')
}

const formatViews = (views) => {
  if (views === undefined || views === null) return "No disponible"
  const num = Number(views)
  if (isNaN(num)) return String(views)
  if (num >= 1e9) return `${(num / 1e9).toFixed(1)}B`
  if (num >= 1e6) return `${(num / 1e6).toFixed(1)}M`
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`
  return num.toString()
}

export async function fetchDixYtdl(url, type = "mp3") {
  const targetType = (type === "video" || type === "mp4") ? "mp4" : "mp3"
  const params = new URLSearchParams({
    url,
    type: targetType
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
    throw new Error(`DixHub HTTP ${res.status}: ${res.statusText}`)
  }

  const json = await res.json()
  if (json?.success && json?.data?.downloadURL) {
    const d = json.data
    const downloadUrl = fixDownloadUrl(d.downloadURL)
    return {
      download: downloadUrl,
      download_url: downloadUrl,
      url: downloadUrl,
      title: d.title || (targetType === "mp4" ? "video" : "audio")
    }
  }

  throw new Error(json?.message || "No se pudo obtener el enlace de descarga de DixHub")
}

const handler = async (m, { conn, text, command }) => {
  if (!text) return m.reply("🎶 Ingresa el nombre o el enlace de YouTube.")

  await m.react("🕘")

  try {
    let url = text.trim()
    let title = "Desconocido"
    let authorName = "Desconocido"
    let durationTimestamp = "Desconocida"
    let views = "Desconocidas"
    let thumbnail = ""

    if (!url.startsWith("https://")) {
      const video = await firstYouTubeResult(text)
      if (!video) return m.reply("🚫 No encontré nada.")
      title = video.title || "Video"
      authorName = video.author?.name || "YouTube"
      durationTimestamp = video.timestamp || "Desconocida"
      views = video.views || "0"
      url = video.url
      thumbnail = video.thumbnail || ""
    }

    const vistas = formatViews(views)
    const isVideo = command.includes('mp4')
    const type = isVideo ? "mp4" : "mp3"

    let thumb3 = null
    try {
      const res3 = await fetch("https://i.ibb.co/7twWLLSw/ecba6992f3b1.jpg", { signal: AbortSignal.timeout(5000) })
      if (res3.ok) thumb3 = Buffer.from(await res3.arrayBuffer())
    } catch {}

    const fkontak = {
      key: { fromMe: false, participant: "0@s.whatsapp.net" },
      message: {
        locationMessage: {
          name: `『 ${title} 』`,
          jpegThumbnail: thumb3
        }
      }
    }

    const caption = `
✧━───『 𝙸𝚗𝚏𝚘 𝚍𝚎𝚕 𝙳𝚘𝚌𝚞𝚖𝚎𝚗𝚝𝚘 』───━✧

🎼 𝑻𝒊́𝒕𝒖𝒍𝒐: ${title}
📺 𝑪𝒂𝒏𝒂𝒍: ${authorName}
👁️ 𝑽𝒊𝒔𝒕𝒂𝒔: ${vistas}
⏳ 𝑫𝒖𝒓𝒂ᶜ𝒊𝒐́𝒏: ${durationTimestamp}
📦 𝑻𝒊𝒑𝒐: ${type.toUpperCase()} DOC
🌐 𝑬𝒏𝒍𝒂𝒄𝒆: ${url}

✧━───『 𝑺𝒉𝒂𝚍𝒐𝒘 𝑩𝒐𝒕 』───━✧
⚡ 𝑷𝒐𝒘𝒆𝒓𝒆𝒅 𝒃𝒚 𝒀𝒐𝒔𝒖𝒆 ⚡
`

    let thumb = null
    if (thumbnail) {
      try {
        const fileRes = await conn.getFile?.(thumbnail)
        thumb = fileRes?.data
      } catch {}
    }

    if (thumb) {
      try {
        await conn.sendMessage(
          m.chat,
          {
            image: thumb,
            caption,
            footer: "⚡ Shadow — Descargas en Documento ⚡",
            headerType: 4
          },
          { quoted: fkontak }
        )
      } catch {}
    }

    await downloadMedia(conn, m, url, type, title)

    await m.react("✅")
  } catch (e) {
    m.reply("❌ Error: " + (e?.message || e))
    await m.react("⚠️").catch(() => null)
  }
}

const downloadMedia = async (conn, m, url, type, originalTitle) => {
  try {
    const isAudio = type === "mp3"
    const msg = isAudio
      ? "🎵 Preparando audio en documento (DixHub)..."
      : "🎬 Preparando video en documento (DixHub)..."

    const sent = await conn.sendMessage(m.chat, { text: msg }, { quoted: m })

    let result = null
    try {
      result = await fetchDixYtdl(url, isAudio ? "mp3" : "mp4")
    } catch (errDix) {
      console.warn("[PLAYDOCS] Error en DixHub, usando fallback:", errDix?.message)
      result = await downloadYouTube(url, isAudio ? "audio" : "video")
    }

    const fileUrl = fixDownloadUrl(result?.download || result?.download_url || result?.url)
    if (!fileUrl) throw new Error("No se pudo obtener el enlace de descarga.")

    const fileTitle = cleanName(result?.title || originalTitle || "Shadow_File")

    let mini = null
    try {
      const audioThumb = await fetch("https://i.ibb.co/7twWLLSw/ecba6992f3b1.jpg", { signal: AbortSignal.timeout(5000) })
      if (audioThumb.ok) mini = Buffer.from(await audioThumb.arrayBuffer())
    } catch {}

    if (isAudio) {
      try {
        await conn.sendMessage(
          m.chat,
          {
            document: { url: fileUrl },
            mimetype: "audio/mpeg",
            fileName: `${fileTitle}.mp3`,
            jpegThumbnail: mini,
            title: fileTitle
          },
          { quoted: m }
        )
      } catch (errDoc) {
        console.warn("[PLAYDOCS AUDIO] Envío por URL falló, descargando buffer:", errDoc?.message)
        const res = await fetch(fileUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await res.arrayBuffer())
        await conn.sendMessage(
          m.chat,
          {
            document: buf,
            mimetype: "audio/mpeg",
            fileName: `${fileTitle}.mp3`,
            jpegThumbnail: mini,
            title: fileTitle
          },
          { quoted: m }
        )
      }
    } else {
      try {
        await conn.sendMessage(
          m.chat,
          {
            document: { url: fileUrl },
            mimetype: "video/mp4",
            fileName: `${fileTitle}.mp4`,
            jpegThumbnail: mini,
            title: fileTitle
          },
          { quoted: m }
        )
      } catch (errDoc) {
        console.warn("[PLAYDOCS VIDEO] Envío por URL falló, descargando buffer:", errDoc?.message)
        const res = await fetch(fileUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await res.arrayBuffer())
        await conn.sendMessage(
          m.chat,
          {
            document: buf,
            mimetype: "video/mp4",
            fileName: `${fileTitle}.mp4`,
            jpegThumbnail: mini,
            title: fileTitle
          },
          { quoted: m }
        )
      }
    }

    await conn.sendMessage(
      m.chat,
      { text: `✅ Entrega completada\n\n🎼 Título: ${fileTitle}`, edit: sent.key }
    )

  } catch (e) {
    m.reply("❌ Error: " + (e?.message || e))
  }
}

handler.command = handler.help = ['mp3doc', 'ytmp3doc', 'mp4doc', 'ytmp4doc']
handler.tags = ['descargas']
handler.register = true

export default handler
