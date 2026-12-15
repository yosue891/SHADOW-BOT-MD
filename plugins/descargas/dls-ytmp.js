import { searchYouTube, firstYouTubeResult } from "../../lib/youtube-search.js"
import { downloadYouTube } from "../../lib/apiowo.js"
import { generateWAMessageContent, generateWAMessageFromContent, proto } from '@whiskeysockets/baileys'

const DIXHUB_YTDL_URL = "https://dixhub.one/v1/ytdl"
const DIXHUB_API_KEY = "dix_4jqvfkj1g3c9"

function cleanName(name) {
  return String(name || "media").replace(/[^\w\s-_.]/gi, "").substring(0, 50)
}

function fixDownloadUrl(url) {
  if (!url || typeof url !== 'string') return url
  return url.replace(/dixhun\.one/gi, 'dixhub.one')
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

const handler = async (m, { conn, text, command, usedPrefix }) => {
  if (!text) return m.reply(`💫 *Shadow invocando*\n\n🎶 Pronuncia el nombre del video o entrega el enlace de YouTube.`)

  const isDirectAudio = ["ytmp3"].includes(command)
  const isDirectVideo = ["playvid", "ytmp4"].includes(command)
  const isSearchAction = ["yt", "ytv"].includes(command)

  try {
    if (isDirectAudio || isDirectVideo) {
      await m.react("🕘")
      let url = text.trim()
      let title = "Video"
      let thumb = ""

      if (!url.startsWith("https://")) {
        const video = await firstYouTubeResult(text)
        if (!video) return m.reply("❌ Nada fue encontrado…")
        url = video.url
        title = video.title
        thumb = video.thumbnail
      }

      await downloadMedia(conn, m, url, title, thumb, isDirectAudio ? "mp3" : "mp4")
      return
    }

    if (isSearchAction) {
      await m.react("🕘")
      const results = await searchYouTube(text)
      const videos = results.videos.slice(0, 6)
      if (!videos.length) return m.reply("❌ No se encontraron resultados.")

      let cards = []
      for (let video of videos) {
        let imageBuffer = null
        try {
          const resThumb = await fetch(video.thumbnail, { signal: AbortSignal.timeout(6000) })
          if (resThumb.ok) {
            imageBuffer = Buffer.from(await resThumb.arrayBuffer())
          }
        } catch {}

        const { imageMessage } = imageBuffer
          ? await generateWAMessageContent({ image: imageBuffer }, { upload: conn.waUploadToServer })
          : { imageMessage: null }

        cards.push({
          body: proto.Message.InteractiveMessage.Body.fromObject({
            text: `✨ *Título:* ${video.title}\n🔔 *Canal:* ${video.author.name}\n🎬 *Duración:* ${video.timestamp}\n👁️ *Vistas:* ${video.views.toLocaleString()}`
          }),
          footer: proto.Message.InteractiveMessage.Footer.fromObject({ text: "Shadow Garden — YouTube" }),
          header: proto.Message.InteractiveMessage.Header.fromObject({
            title: "Resultados de Búsqueda",
            hasMediaAttachment: Boolean(imageMessage),
            imageMessage
          }),
          nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
            messageVersion: 1,
            buttons: [
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                  display_text: "🎵 Audio",
                  id: `${usedPrefix}ytmp3 ${video.url}`
                })
              },
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                  display_text: "🎥 Video",
                  id: `${usedPrefix}ytmp4 ${video.url}`
                })
              },
              {
                name: "cta_url",
                buttonParamsJson: JSON.stringify({
                  display_text: "🌐 Ver en YouTube",
                  url: video.url
                })
              }
            ]
          })
        })
      }

      const messageContent = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
          message: {
            interactiveMessage: proto.Message.InteractiveMessage.fromObject({
              body: proto.Message.InteractiveMessage.Body.create({ text: `🌑✦ Resultados para: *${text}*` }),
              footer: proto.Message.InteractiveMessage.Footer.create({ text: "Selecciona una opción del carrusel" }),
              carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.fromObject({ messageVersion: 1, cards })
            })
          }
        }
      }, { quoted: m })

      await conn.relayMessage(m.chat, messageContent.message, { messageId: messageContent.key.id })
      await m.react("✅")
    }

  } catch (error) {
    await m.reply(`❌ *Shadow — Error*\n\n${error.message}`)
    await m.react("⚠️")
  }
}

const downloadMedia = async (conn, m, url, title, thumbnail, type) => {
  try {
    const isAudio = type === "mp3" || type === "audio"
    const cleanTitle = cleanName(title) + (isAudio ? ".mp3" : ".mp4")
    const msg = `🎶 *Shadow — Descarga en curso*\n\n✨ *Título:* ${title}\n🌌 Preparando tu ${isAudio ? "audio (MP3)..." : "video (MP4)..."}`

    let sent = await conn.sendMessage(m.chat, { text: msg }, { quoted: m })

    let result = null
    try {
      result = await fetchDixYtdl(url, isAudio ? "mp3" : "mp4")
    } catch (errDix) {
      console.warn("[YTMP] Error en DixHub, reintentando con fallback:", errDix?.message)
      result = await downloadYouTube(url, isAudio ? "audio" : "video")
    }

    const downloadUrl = fixDownloadUrl(result?.download || result?.download_url || result?.url)
    if (!downloadUrl) throw new Error("No se pudo obtener el enlace de descarga.")
    const fileTitle = cleanName(result.title || title)

    if (isAudio) {
      try {
        await conn.sendMessage(m.chat, {
          audio: { url: downloadUrl },
          mimetype: "audio/mpeg",
          fileName: `${fileTitle}.mp3`,
          ptt: false
        }, { quoted: m })
      } catch (errSend) {
        console.warn("[YTMP AUDIO] Falló envío por URL, descargando buffer:", errSend?.message)
        const res = await fetch(downloadUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await res.arrayBuffer())
        await conn.sendMessage(m.chat, {
          audio: buf,
          mimetype: "audio/mpeg",
          fileName: `${fileTitle}.mp3`,
          ptt: false
        }, { quoted: m })
      }
    } else {
      try {
        await conn.sendMessage(m.chat, {
          video: { url: downloadUrl },
          mimetype: "video/mp4",
          fileName: `${fileTitle}.mp4`
        }, { quoted: m })
      } catch (errSend) {
        console.warn("[YTMP VIDEO] Falló envío por URL, descargando buffer:", errSend?.message)
        const res = await fetch(downloadUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
          signal: AbortSignal.timeout(60000)
        })
        const buf = Buffer.from(await res.arrayBuffer())
        await conn.sendMessage(m.chat, {
          video: buf,
          mimetype: "video/mp4",
          fileName: `${fileTitle}.mp4`
        }, { quoted: m })
      }
    }

    await conn.sendMessage(m.chat, {
      text: `🎶 *Shadow — Operación completada*\n\n✨ *Título:* ${fileTitle}\n🌌 Entregado con éxito.`,
      edit: sent.key
    })
    await m.react("✅")

  } catch (error) {
    await m.reply(`❌ *Shadow — Falla*\n\n${error.message}`)
    await m.react("❌")
  }
}

handler.command = ["ytmp3", "playvid", "ytv", "ytmp4", "yt"]
handler.tags = ["descargas"]
handler.register = true

export default handler
