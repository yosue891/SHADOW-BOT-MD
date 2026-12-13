import fs from "fs"
import os from "os"
import path from "path"
import { Readable } from "stream"
import { pipeline } from "stream/promises"

const NEXORA_BASE_URL = "https://nexora-api-by-leo.vercel.app"
const NEXORA_APKMOD_PATH = "/api/descargas/apkmod"
const NEXORA_API_KEY = "owner_JXDg7IqHr2vkuIukTPIvipcF4lEPRCPg" // <- pon tu apikey aquí

function cleanName(name) {
  const cleaned = String(name || "app").replace(/[^\w\s._-]/gi, "").trim()
  return (cleaned || "app").substring(0, 70)
}

function pick(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k]
    if (v !== undefined && v !== null && v !== "") return v
  }
  return null
}

async function fetchApkMod(query) {
  const params = new URLSearchParams({ q: query, query, apikey: NEXORA_API_KEY })

  const apiUrl = `${NEXORA_BASE_URL}${NEXORA_APKMOD_PATH}?${params.toString()}`
  const res = await fetch(apiUrl, {
    method: "GET",
    headers: {
      "x-api-key": NEXORA_API_KEY,
      "Accept": "application/json, application/vnd.android.package-archive, */*",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    },
    signal: AbortSignal.timeout(120000)
  })

  if (!res.ok) {
    let detail = ""
    try { detail = (await res.text()).slice(0, 200) } catch {}
    throw new Error(`La API respondió ${res.status} ${res.statusText} ${detail}`.trim())
  }

  const ct = (res.headers.get("content-type") || "").toLowerCase()

  // La API entrega el archivo directamente (no JSON)
  if (!ct.includes("json")) {
    try { await res.body?.cancel() } catch {}
    const cd = res.headers.get("content-disposition") || ""
    const nameMatch = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
    const len = Number(res.headers.get("content-length"))
    return {
      download: res.url || apiUrl,
      direct: true,
      title: nameMatch ? decodeURIComponent(nameMatch[1]).replace(/\.apk$/i, "") : query,
      size: len ? `${(len / (1024 * 1024)).toFixed(2)} MB` : null
    }
  }

  const json = await res.json()
  const data = json?.data ?? json?.result ?? json
  const items = (Array.isArray(data) ? data : [data]).filter(i => i && typeof i === "object")
  // Prefiere el primer resultado que la API ya resolvió a enlace directo (trae comando o archivo)
  const item = items.find(i => i.comando || i.archivo) || items[0]

  if (!item || typeof item !== "object") throw new Error("La API no devolvió resultados.")

  const download = pick(item, ["descarga", "download", "downloadUrl", "download_url", "downloadURL", "dl", "link", "url", "archivo", "apk", "file"])
  if (!download) throw new Error("La API no devolvió un enlace de descarga.")

  return {
    download: String(download),
    fallback: pick(item, ["archivo"]),
    resolved: Boolean(item.comando || item.archivo),
    enlaces: Array.isArray(item.enlaces) ? item.enlaces : [],
    title: pick(item, ["nombre", "title", "name", "app", "appName"]) || query,
    version: pick(item, ["version", "ver"]),
    size: pick(item, ["tamano", "tamaño", "size", "filesize", "fileSize"]),
    developer: pick(item, ["developer", "author", "dev"]),
    mod: pick(item, ["mod", "modInfo", "mod_info", "resumen", "description"]),
    requisitos: pick(item, ["requisitos", "requirements"]),
    pagina: pick(item, ["pagina", "page"]),
    icon: pick(item, ["icono", "icon", "thumbnail", "image", "thumb"])
  }
}

async function isDirectFile(url) {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000)
    })
    const ct = (r.headers.get("content-type") || "").toLowerCase()
    try { await r.body?.cancel() } catch {}
    return r.ok && !ct.includes("text/html")
  } catch {
    return false
  }
}

async function downloadToDisk(url, fileName) {
  const tmpPath = path.join(os.tmpdir(), `apkmod_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.apk`)
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", "Referer": new URL(url).origin + "/" },
    redirect: "follow"
  })
  if (!r.ok) throw new Error(`No se pudo descargar el APK (${r.status}).`)
  const ct = (r.headers.get("content-type") || "").toLowerCase()
  if (ct.includes("text/html")) {
    try { await r.body?.cancel() } catch {}
    throw new Error("El enlace devolvió una página web, no un APK.")
  }
  try {
    await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmpPath))
  } catch (err) {
    fs.promises.unlink(tmpPath).catch(() => {})
    throw err
  }
  return tmpPath
}

const handler = async (m, { conn, text, usedPrefix, command }) => {
  try {
    let query = (text || "").trim()
    if (!query) {
      const fullText = (m.text || "").trim()
      const prefixRegex = new RegExp(`^${usedPrefix || "\\."}${command}\\s*`, "i")
      query = fullText.replace(prefixRegex, "").trim()
    }

    if (!query) {
      return m.reply(
        `📲 *ᴀᴘᴋ ᴍᴏᴅ* 📲\n\n` +
        `> Ingresa el nombre de la aplicación que quieres descargar.\n\n` +
        `*Ejemplos:*\n` +
        `• *${usedPrefix}${command}* Minecraft\n` +
        `• *${usedPrefix}${command}* WhatsApp Plus`
      )
    }

    if (!NEXORA_API_KEY) {
      return m.reply("❌ Falta configurar la apikey de Nexora en el comando.")
    }

    try { await m.react("🔎") } catch {}

    const apk = await fetchApkMod(query)

    let info = `📲 *APK MOD* 📲\n\n`
    info += `📌 *Nombre:* ${apk.title}\n`
    if (apk.version) info += `🏷️ *Versión:* ${apk.version}\n`
    if (apk.size) info += `📦 *Tamaño:* ${apk.size}\n`
    if (apk.requisitos) info += `📱 *Requisitos:* ${apk.requisitos}\n`
    if (apk.developer) info += `👤 *Desarrollador:* ${apk.developer}\n`
    if (apk.mod) info += `🛠️ *Mod:* ${String(apk.mod).slice(0, 200)}\n`
    info += `\n⏳ _Enviando archivo, por favor espera..._`

    let sentInfo = false
    if (apk.icon) {
      try {
        await conn.sendMessage(m.chat, { image: { url: apk.icon }, caption: info }, { quoted: m })
        sentInfo = true
      } catch (errImg) {
        console.warn("[APKMOD] No se pudo enviar el icono:", errImg?.message)
      }
    }
    if (!sentInfo) {
      await conn.sendMessage(m.chat, { text: info }, { quoted: m })
    }

    if (!apk.direct && !(await isDirectFile(apk.download))) {
      const extra = (apk.enlaces || [])
        .filter(e => e?.url)
        .map(e => `• ${e.servidor || "Enlace"}: ${e.url}`)
        .join("\n")
      await conn.sendMessage(
        m.chat,
        { text: `🔗 *Enlace de descarga:*\n${apk.download}\n${extra ? `\n*Otros enlaces:*\n${extra}\n` : ""}\n> _No hay enlace directo del archivo, ábrelo en tu navegador._` },
        { quoted: m }
      )
      try { await m.react("✅") } catch {}
      return
    }

    let ext = "apk"
    try {
      const m2 = decodeURIComponent(new URL(apk.download).pathname).match(/\.(apk|xapk|apks|zip)$/i)
      if (m2) ext = m2[1].toLowerCase()
    } catch {}
    const fileName = `${cleanName(apk.title)}${apk.version ? `_${cleanName(apk.version)}` : ""}.${ext}`
    const mimetype = ext === "apk" ? "application/vnd.android.package-archive" : "application/octet-stream"

    let tmpPath = null
    try {
      try {
        tmpPath = await downloadToDisk(apk.download, fileName)
      } catch (errDl) {
        if (!apk.fallback || apk.fallback === apk.download) throw errDl
        console.warn("[APKMOD] Descarga directa falló, probando archivo:", errDl?.message)
        tmpPath = await downloadToDisk(apk.fallback, fileName)
      }
      await conn.sendMessage(
        m.chat,
        { document: { url: tmpPath }, mimetype, fileName },
        { quoted: m }
      )
    } finally {
      if (tmpPath) fs.promises.unlink(tmpPath).catch(() => {})
    }

    try { await m.react("✅") } catch {}
  } catch (e) {
    console.error("[APKMOD error]", e)
    const errDetail = e?.message || String(e)
    try {
      await m.reply(`❌ Error en apkmod: ${errDetail}`)
    } catch {
      await conn.sendMessage(m.chat, { text: `❌ Error en apkmod: ${errDetail}` })
    }
    try { await m.react("❌") } catch {}
  }
}

handler.help = ["apkmod <app>"]
handler.tags = ["descargas"]
handler.command = ["apkmod", "apk", "modapk"]
handler.register = false

export default handler
