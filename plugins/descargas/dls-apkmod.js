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

  return {
    download: download ? String(download) : null,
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

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

function downloadHeaders(url) {
  let referer = ""
  try {
    const u = new URL(url)
    referer = /mediafire\.com$/i.test(u.hostname) ? "https://www.mediafire.com/" : u.origin + "/"
  } catch {}
  return {
    "User-Agent": BROWSER_UA,
    "Accept": "*/*",
    "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
    ...(referer ? { "Referer": referer } : {})
  }
}

// De un enlace directo de MediaFire (downloadXXXX.mediafire.com/.../<quickkey>/<archivo>) saca la página del archivo
function mediafirePageFromDirect(url) {
  try {
    const u = new URL(url)
    if (!/^download\d*\.mediafire\.com$/i.test(u.hostname)) return null
    const parts = u.pathname.split("/").filter(Boolean)
    if (parts.length < 3) return null
    const name = parts[parts.length - 1]
    const key = parts[parts.length - 2]
    return `https://www.mediafire.com/file/${key}/${name}/file`
  } catch {
    return null
  }
}

// Pide un enlace directo NUEVO a MediaFire desde la IP del bot (los enlaces suelen quedar atados a la IP que los pidió)
async function resolveMediafire(pageUrl) {
  const r = await fetch(pageUrl, {
    headers: { "User-Agent": BROWSER_UA, "Accept": "text/html,*/*", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" },
    redirect: "follow",
    signal: AbortSignal.timeout(30000)
  })
  if (!r.ok) throw new Error(`MediaFire respondió ${r.status} al abrir la página del archivo.`)
  const html = await r.text()

  const scrambled = html.match(/data-scrambled-url="([^"]+)"/)
  if (scrambled) {
    try {
      const decoded = Buffer.from(scrambled[1], "base64").toString("utf8")
      if (/^https?:\/\//i.test(decoded)) return decoded
    } catch {}
  }
  const direct = html.match(/https?:\/\/download\d*\.mediafire\.com\/[^"'\s<>]+/i)
  if (direct) return direct[0].replace(/&amp;/g, "&")
  return null
}

async function downloadToDisk(url, attempts = 3) {
  let lastErr = null
  for (let i = 1; i <= attempts; i++) {
    const tmpPath = path.join(os.tmpdir(), `apkmod_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.apk`)
    try {
      const r = await fetch(url, { headers: downloadHeaders(url), redirect: "follow" })
      if (!r.ok) {
        try { await r.body?.cancel() } catch {}
        const err = new Error(`No se pudo descargar el APK (${r.status}).`)
        err.status = r.status
        throw err
      }
      const ct = (r.headers.get("content-type") || "").toLowerCase()
      if (ct.includes("text/html")) {
        try { await r.body?.cancel() } catch {}
        const err = new Error("El enlace devolvió una página web, no un APK.")
        err.status = 0
        err.isHtml = true
        throw err
      }
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmpPath))
      return tmpPath
    } catch (err) {
      fs.promises.unlink(tmpPath).catch(() => {})
      lastErr = err
      // 401/403/404 y páginas web no mejoran reintentando el mismo enlace
      if (err.status === 401 || err.status === 403 || err.status === 404 || err.isHtml) throw err
      console.warn(`[APKMOD] Intento ${i}/${attempts} falló:`, err?.message || err)
      if (i < attempts) await sleep(3000 * i)
    }
  }
  throw lastErr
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

    const sendLinkFallback = async (reason) => {
      const extra = (apk.enlaces || [])
        .filter(e => e?.url)
        .map(e => `• ${e.servidor || "Enlace"}: ${e.url}`)
        .join("\n")
      await conn.sendMessage(
        m.chat,
        { text: `🔗 *Enlace de descarga:*\n${apk.download || apk.pagina || ""}\n${extra ? `\n*Otros enlaces:*\n${extra}\n` : ""}\n> _${reason}_` },
        { quoted: m }
      )
    }

    let ext = "apk"
    try {
      const m2 = decodeURIComponent(new URL(apk.download).pathname).match(/\.(apk|xapk|apks|zip)$/i)
      if (m2) ext = m2[1].toLowerCase()
    } catch {}
    const fileName = `${cleanName(apk.title)}${apk.version ? `_${cleanName(apk.version)}` : ""}.${ext}`
    const mimetype = ext === "apk" ? "application/vnd.android.package-archive" : "application/octet-stream"

    if (!apk.download) {
      await sendLinkFallback("La API no encontró un enlace directo para esta app. Ábrelo en tu navegador.")
      try { await m.react("⚠️") } catch {}
      return
    }

    let tmpPath = null
    let lastErr = null
    const tried = new Set()

    const attemptDownload = async (u) => {
      if (!u || tried.has(u)) return false
      tried.add(u)
      try {
        tmpPath = await downloadToDisk(u)
        return true
      } catch (errDl) {
        lastErr = errDl
        console.warn("[APKMOD] Descarga falló:", u, errDl?.message)
        return false
      }
    }

    // Pide un enlace nuevo de MediaFire desde este servidor y lo descarga
    const attemptMediafire = async (pageUrl) => {
      if (!pageUrl || tried.has(pageUrl)) return false
      tried.add(pageUrl)
      try {
        const fresh = await resolveMediafire(pageUrl)
        if (!fresh) return false
        return await attemptDownload(fresh)
      } catch (errMf) {
        lastErr = errMf
        console.warn("[APKMOD] No se pudo resolver MediaFire:", errMf?.message)
        return false
      }
    }

    let ok = false
    for (const candidate of [apk.download, apk.fallback]) {
      if (!candidate) continue
      ok = await attemptDownload(candidate)
      if (ok) break
      if (lastErr?.status === 403 || lastErr?.status === 401) {
        ok = await attemptMediafire(mediafirePageFromDirect(candidate))
        if (ok) break
      }
    }
    if (!ok) {
      for (const e of apk.enlaces || []) {
        if (e?.url && /mediafire\.com\/file\//i.test(e.url)) {
          ok = await attemptMediafire(e.url)
          if (ok) break
        }
      }
    }

    if (!tmpPath) {
      await sendLinkFallback(`No pude descargar el archivo (${lastErr?.message || "sin detalle"}). Ábrelo en tu navegador.`)
      try { await m.react("⚠️") } catch {}
      return
    }

    try {
      await conn.sendMessage(
        m.chat,
        { document: { url: tmpPath }, mimetype, fileName },
        { quoted: m, mediaUploadTimeoutMs: 30 * 60 * 1000 }
      )
    } finally {
      fs.promises.unlink(tmpPath).catch(() => {})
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
