import { generateWAMessageContent, generateWAMessageFromContent, proto } from "@whiskeysockets/baileys" // usa el mismo paquete de Baileys que tu bot

const NEXORA_BASE_URL = "https://nexora-api-by-leo.vercel.app"
const NEXORA_APKMOD_PATH = "/api/descargas/apkmod"
const NEXORA_API_KEY = process.env.NEXORA_API_KEY || "owner_JXDg7IqHr2vkuIukTPIvipcF4lEPRCPg" // <- pon tu apikey NUEVA aquí
const BORRAR_EN_MS = 60 * 1000

function pick(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k]
    if (v !== undefined && v !== null && v !== "") return v
  }
  return null
}

async function fetchApkMod(query) {
  const params = new URLSearchParams({ q: query, query, apikey: NEXORA_API_KEY })
  const apiUrl = `${NEXORA_BASE_URL}${NEXORA_APKMOD_PATH}?${params}`
  const res = await fetch(apiUrl, {
    headers: { "x-api-key": NEXORA_API_KEY, "Accept": "application/json, */*" },
    signal: AbortSignal.timeout(120000)
  })

  if (!res.ok) {
    try { await res.body?.cancel() } catch {}
    throw new Error(`La API respondió ${res.status} ${res.statusText}`)
  }

  // Si la API responde con el archivo, se cancela: nunca se descarga
  if (!(res.headers.get("content-type") || "").toLowerCase().includes("json")) {
    try { await res.body?.cancel() } catch {}
    return { title: query, download: res.url, enlaces: [] }
  }

  const json = await res.json()
  const data = json?.data ?? json?.result ?? json
  const items = (Array.isArray(data) ? data : [data]).filter(i => i && typeof i === "object")
  // Prefiere el nombre que coincida con la búsqueda; si no, respeta el primer resultado de la API
  const limpiar = t => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
  const buscado = limpiar(query)
  const nombreDe = i => limpiar(pick(i, ["nombre", "title", "name", "app", "appName"]))
  const item = items.find(i => nombreDe(i) === buscado) || items[0]
  if (!item) throw new Error("La API no devolvió resultados.")

  return {
    title: pick(item, ["nombre", "title", "name", "app", "appName"]) || query,
    download: pick(item, ["descarga", "download", "downloadUrl", "download_url", "downloadURL", "dl", "link", "url", "archivo", "apk", "file"]),
    fallback: pick(item, ["archivo"]),
    enlaces: Array.isArray(item.enlaces) ? item.enlaces : [],
    version: pick(item, ["version", "ver"]),
    size: pick(item, ["tamano", "tamaño", "size", "filesize", "fileSize"]),
    pagina: pick(item, ["pagina", "page"]),
    icon: pick(item, ["icono", "icon", "thumbnail", "image", "thumb"])
  }
}

// Los enlaces directos de MediaFire suelen quedar atados a la IP del que los pidió: se usa la página del archivo
function mediafirePage(url) {
  try {
    const u = new URL(url)
    if (!/^download\d*\.mediafire\.com$/i.test(u.hostname)) return null
    const parts = u.pathname.split("/").filter(Boolean)
    if (parts.length < 3) return null
    return `https://www.mediafire.com/file/${parts.at(-2)}/${parts.at(-1)}/file`
  } catch {
    return null
  }
}

function elegirEnlace(apk) {
  const urls = (apk.enlaces || []).map(e => e?.url).filter(Boolean)
  const candidatos = [
    mediafirePage(apk.download),
    mediafirePage(apk.fallback),
    urls.find(u => /mediafire\.com\/file\//i.test(u)),
    apk.download,
    apk.fallback,
    apk.pagina,
    ...urls
  ]
  // Nunca se envía un enlace que contenga tu apikey
  return candidatos.map(u => String(u || "")).find(u => /^https?:\/\//i.test(u) && !u.includes(NEXORA_API_KEY))
}

function infoApk(apk) {
  let info = `📲 *APK MOD*\n\n📌 *Nombre:* ${String(apk.title).trim()}`
  if (apk.version) info += `\n🏷️ *Versión:* ${apk.version}`
  if (apk.size) info += `\n📦 *Tamaño:* ${apk.size}`
  return info
}

// Aviso del grupo: mismos datos e imagen, sin botón ni enlace
async function avisarGrupo(conn, m, apk) {
  const texto = `${infoApk(apk)}\n\n📩 _Te envié el enlace al privado. Tienes 1 minuto._`
  if (apk.icon) {
    try {
      return await conn.sendMessage(m.chat, { image: { url: apk.icon }, caption: texto }, { quoted: m })
    } catch (e) {
      console.warn("[APKMOD] No se pudo enviar la imagen al grupo:", e?.message)
    }
  }
  return conn.sendMessage(m.chat, { text: texto }, { quoted: m })
}

async function enviarBoton(conn, jid, apk, url) {
  const nombre = String(apk.title).trim()

  const texto = `${infoApk(apk)}\n\n⏱️ _Este mensaje se eliminará en 1 minuto._`

  let header = { hasMediaAttachment: false }
  if (apk.icon) {
    try {
      const { imageMessage } = await generateWAMessageContent({ image: { url: apk.icon } }, { upload: conn.waUploadToServer })
      header = { hasMediaAttachment: true, imageMessage }
    } catch (e) {
      console.warn("[APKMOD] No se pudo cargar el icono:", e?.message)
    }
  }

  const content = {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage: {
          header,
          body: { text: texto },
          footer: { text: "Toca el botón para descargar" },
          nativeFlowMessage: {
            messageVersion: 1,
            buttons: [{
              name: "cta_url",
              buttonParamsJson: JSON.stringify({
                display_text: `⬇️ ${Array.from(nombre).slice(0, 35).join("")}`,
                url
              })
            }]
          }
        }
      }
    }
  }

  const msg = generateWAMessageFromContent(jid, proto.Message.fromObject(content), {
    userJid: conn.user?.id || conn.user?.jid
  })

  await conn.relayMessage(jid, msg.message, {
    messageId: msg.key.id,
    additionalNodes: [
      {
        tag: "biz",
        attrs: {},
        content: [{
          tag: "interactive",
          attrs: { type: "native_flow", v: "1" },
          content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" }, content: [] }]
        }]
      }
    ]
  })

  console.log("[APKMOD] Botón enviado a", jid, msg.key.id)

  setTimeout(() => {
    conn.sendMessage(jid, { delete: msg.key })
      .catch(e => console.warn("[APKMOD] No se pudo eliminar:", e?.message))
  }, BORRAR_EN_MS)
}

const handler = async (m, { conn, text, usedPrefix, command }) => {
  try {
    const query = (text || "").trim()
    if (!query) {
      return m.reply(`📲 Escribe el nombre de la app o juego.\n\n*Ejemplo:* ${usedPrefix}${command} Minecraft`)
    }
    if (!NEXORA_API_KEY) return m.reply("❌ Falta configurar la apikey de Nexora.")

    try { await m.react("🔎") } catch {}

    const apk = await fetchApkMod(query)
    const url = elegirEnlace(apk)
    if (!url) {
      try { await m.react("⚠️") } catch {}
      return m.reply("⚠️ No encontré un enlace de descarga para esa app.")
    }

    const privado = m.sender.replace(/:\d+(?=@)/, "")
    await enviarBoton(conn, privado, apk, url)

    if (m.chat !== privado) await avisarGrupo(conn, m, apk)
    try { await m.react("✅") } catch {}
  } catch (e) {
    console.error("[APKMOD error]", e)
    await m.reply("❌ No se pudo obtener el enlace. Inténtalo de nuevo.")
    try { await m.react("❌") } catch {}
  }
}

handler.help = ["apkmod <app>"]
handler.tags = ["descargas"]
handler.command = ["apkmod", "apk", "modapk"]
handler.register = false

export default handler
