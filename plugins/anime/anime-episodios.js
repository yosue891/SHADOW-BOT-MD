// echo por michigelybam -michis proyecto
// descargas de mega integradas con scraper propio (megajs) + nexray / CloudRAID fallback

import axios from "axios";
import * as cheerio from "cheerio";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { File as MegaFile } from "megajs";

const BASE = "https://animeav1.com";
const NEXRAY = "https://api.nexray.eu.cc/downloader/mega";

const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36";

const MEGA_RE = /^https:\/\/mega\.nz\/file\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]+$/i;

const http = axios.create({
  baseURL: BASE,
  timeout: 20000,
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "es-ES,es;q=0.9",
  },
});

async function loadPage(url) {
  const { data } = await http.get(url);
  return cheerio.load(data);
}

function abs(url, base = BASE) {
  if (!url) return null;
  try {
    return new URL(url, base).href;
  } catch {
    return null;
  }
}

function clean(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function slugFromHref(href) {
  const m = String(href || "").match(
    /\/media\/([^/?#]+)(?:\/(\d+))?/
  );

  return m
    ? { slug: m[1], episode: m[2] ? Number(m[2]) : null }
    : null;
}

function findCard($, el, selector = "img") {
  let node = $(el);

  for (let i = 0; i < 5; i++) {
    if (node.find(selector).length) return node;
    node = node.parent();
    if (!node.length) break;
  }

  return $(el).parent();
}

const TYPE_RE =
  /^(TV Anime|Película|Pelicula|OVA|ONA|Especial|Movie|Special|TV)$/i;

// CATÁLOGO

function parseAnimeCards($) {
  const seen = new Set();
  const results = [];

  $("a[href]").each((_, a) => {
    const parsed = slugFromHref($(a).attr("href"));

    if (!parsed || parsed.episode !== null || seen.has(parsed.slug)) return;

    const card = findCard($, a, "img[src*='/covers/']");
    const cover = card.find("img[src*='/covers/']").first().attr("src");

    const title =
      clean(card.find("h3, h2").first().text()) ||
      clean($(a).attr("title")) ||
      clean($(a).text()).replace(/^Ver\s+/i, "");

    if (!cover || !title) return;

    seen.add(parsed.slug);

    const texts = card
      .find("div, span, p")
      .toArray()
      .map(n => clean($(n).children().length ? "" : $(n).text()))
      .filter(Boolean);

    const type = texts.find(t => TYPE_RE.test(t)) || null;

    const synopsis =
      texts.filter(t => t.length > 60 && t !== title)
        .sort((a, b) => b.length - a.length)[0] || "";

    results.push({
      slug: parsed.slug,
      title,
      type,
      cover: abs(cover),
      synopsis,
      url: `${BASE}/media/${parsed.slug}`,
    });
  });

  return results;
}

export async function getCatalog(page = 1, filters = {}) {
  const params = new URLSearchParams({
    page: String(page),
    ...filters,
  });

  return parseAnimeCards(
    await loadPage(`/catalogo?${params}`)
  );
}

export async function searchAnime(query, { maxPages = 8 } = {}) {
  const q = clean(query).toLowerCase();
  if (!q) throw new Error("Escribe qué anime buscar");

  const tokens = q.split(" ").filter(Boolean);
  const matches = item =>
    tokens.every(t => item.title.toLowerCase().includes(t));

  try {
    const $ = await loadPage(
      `/catalogo?search=${encodeURIComponent(query)}`
    );

    const found = parseAnimeCards($).filter(matches);
    if (found.length) return found;
  } catch {}

  const all = [];

  for (let page = 1; page <= maxPages; page += 3) {
    const batch = await Promise.all(
      [page, page + 1, page + 2]
        .filter(p => p <= maxPages)
        .map(p => getCatalog(p).catch(() => []))
    );

    batch.flat().forEach(item => all.push(item));

    const found = all.filter(matches);
    if (found.length >= 5) return found;
  }

  return all.filter(matches);
}

// ÚLTIMOS EPISODIOS

export async function getLatestEpisodes() {
  const $ = await loadPage("/");
  const seen = new Set();
  const episodes = [];

  $("a[href]").each((_, a) => {
    const parsed = slugFromHref($(a).attr("href"));

    if (!parsed || parsed.episode === null) return;

    const key = `${parsed.slug}/${parsed.episode}`;
    if (seen.has(key)) return;

    const card = findCard($, a, "img[src*='/thumbnails/']");
    const thumb = card.find("img[src*='/thumbnails/']")
      .first().attr("src");

    if (!thumb) return;

    seen.add(key);

    const texts = card
      .find("div, span, p, h3")
      .toArray()
      .map(n => clean($(n).children().length ? "" : $(n).text()))
      .filter(Boolean);

    const title = texts.find(
      t => !/^hace\b/i.test(t) &&
        !/^episodio\b/i.test(t) &&
        !/^\d+$/.test(t) &&
        !/^ver\b/i.test(t)
    ) || parsed.slug;

    episodes.push({
      slug: parsed.slug,
      title,
      episode: parsed.episode,
      thumbnail: abs(thumb),
      ago: texts.find(t => /^hace\b/i.test(t)) || null,
      url: `${BASE}/media/${parsed.slug}/${parsed.episode}`,
    });
  });

  return episodes;
}

// INFORMACIÓN

export async function getAnimeInfo(slugOrUrl) {
  const parsed = slugFromHref(slugOrUrl) || {
    slug: String(slugOrUrl).trim(),
  };

  const slug = parsed.slug;
  if (!slug) throw new Error("Anime inválido");

  const $ = await loadPage(`/media/${slug}`);
  const title = clean($("h1").first().text());

  if (!title) throw new Error("No se encontró el anime");

  const altTitle = clean($("h2").first().text());

  const metaLine = $("p, span, div")
    .toArray()
    .map(n => clean($(n).children().length ? "" : $(n).text()))
    .find(t => t.includes("•") && t.length < 120) || "";

  const [type, year, season, status] =
    metaLine.split("•").map(clean);

  const genres = $("a[href*='catalogo?genre=']")
    .toArray()
    .map(a => clean($(a).text()))
    .filter(Boolean);

  const synopsis = $("p")
    .toArray()
    .map(n => clean($(n).text()))
    .sort((a, b) => b.length - a.length)[0] || "";

  const poster = $("img[src*='/covers/']").first().attr("src");
  const backdrop = $("img[src*='/backdrops/']").first().attr("src");

  const seen = new Set();
  const episodes = [];

  $("a[href]").each((_, a) => {
    const ep = slugFromHref($(a).attr("href"));

    if (!ep || ep.slug !== slug || ep.episode === null ||
        seen.has(ep.episode)) return;

    seen.add(ep.episode);

    const card = findCard($, a, "img");

    episodes.push({
      number: ep.episode,
      thumbnail: abs(card.find("img").first().attr("src")),
      url: `${BASE}/media/${slug}/${ep.episode}`,
    });
  });

  episodes.sort((a, b) => a.number - b.number);

  return {
    slug,
    title,
    altTitle: altTitle && altTitle !== title ? altTitle : null,
    type: type || null,
    year: year || null,
    season: season || null,
    status: status || null,
    genres,
    synopsis,
    poster: abs(poster),
    backdrop: abs(backdrop),
    url: `${BASE}/media/${slug}`,
    episodes,
  };
}

// FUENTES Y DESCARGAS DE EPISODIOS

export async function getEpisodeSources(slugOrUrl, episode = null) {
  let episodeUrl;

  if (/^https?:\/\//i.test(slugOrUrl)) {
    episodeUrl = slugOrUrl;
  } else {
    const slug = String(slugOrUrl).trim();

    if (!/^[a-zA-Z0-9-]+$/.test(slug) ||
        !Number.isInteger(Number(episode)) ||
        Number(episode) < 1) {
      throw new Error("Episodio inválido");
    }

    episodeUrl = `${BASE}/media/${slug}/${episode}`;
  }

  const { data } = await http.get(episodeUrl);
  const $ = cheerio.load(data);

  const sources = [];
  const embeds = [];
  const downloads = [];

  function addDownload(url, server = "Desconocido", language = "N/A") {
    const finalUrl = abs(url, episodeUrl);

    if (!finalUrl || !/^https?:\/\//i.test(finalUrl)) return;

    if (downloads.some(d => d.url === finalUrl)) return;

    downloads.push({
      server,
      language,
      url: finalUrl,
    });
  }

  function addSource(url, referer) {
    const finalUrl = abs(url, referer);
    if (!finalUrl) return;

    const type = /\.m3u8(?:[?#]|$)/i.test(finalUrl)
      ? "hls"
      : /\.mp4(?:[?#]|$)/i.test(finalUrl)
        ? "mp4"
        : null;

    if (!type || sources.some(s => s.url === finalUrl)) return;

    sources.push({ url: finalUrl, type, referer });
  }

  function addEmbed(url) {
    const finalUrl = abs(url, episodeUrl);

    if (finalUrl && !embeds.some(e => e.url === finalUrl)) {
      embeds.push({ url: finalUrl });
    }
  }

  $("a[href], iframe[src], video[src], source[src]")
    .each((_, el) => {
      const tag = el.tagName.toLowerCase();
      const url = $(el).attr("href") || $(el).attr("src");
      if (!url) return;

      const text = clean($(el).text() + " " +
        $(el).attr("title") + " " +
        $(el).attr("class"));

      if (/mega\.nz\/file\//i.test(url)) {
        addDownload(url, "Mega", /dub/i.test(text) ? "DUB" : "SUB");
      } else if (/1fichier/i.test(url)) {
        addDownload(url, "1Fichier");
      } else if (/transferit/i.test(url)) {
        addDownload(url, "TransferIt");
      } else if (/mp4upload/i.test(url)) {
        addDownload(url, "MP4Upload");
      } else if (tag === "iframe") {
        addEmbed(url);
      } else {
        addSource(url, episodeUrl);
      }
    });

  // Buscar enlaces MEGA declarados en el HTML
  const rawHtml = data
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&");

  const megaLinks = rawHtml.match(
    /https?:\/\/mega\.nz\/file\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]+/gi
  ) || [];

  for (const url of megaLinks) {
    addDownload(url, "Mega");
  }

  // Inspección de reproductores externos
  for (const embed of embeds) {
    try {
      const response = await axios.get(embed.url, {
        timeout: 15000,
        headers: {
          "User-Agent": USER_AGENT,
          Referer: episodeUrl,
        },
      });

      const player = cheerio.load(response.data);

      player("video[src], video source[src], source[src]")
        .each((_, el) => {
          addSource(player(el).attr("src"), embed.url);
        });
    } catch (error) {
      embed.error = error.response?.status
        ? `HTTP ${error.response.status}`
        : error.message;
    }
  }

  return {
    episodeUrl,
    sources,
    embeds,
    downloads,
  };
}

// SOLO ENLACES MEGA DE UN EPISODIO

export async function getMegaLinks(slugOrUrl, episode = null) {
  const { downloads } = await getEpisodeSources(slugOrUrl, episode);

  return downloads.filter(
    d => d.server === "Mega" && MEGA_RE.test(d.url)
  );
}

// NEXRAY: RESOLVER ENLACE MEGA

export async function resolveMega(megaUrl) {
  if (!MEGA_RE.test(megaUrl)) {
    throw new Error("Enlace MEGA inválido");
  }

  const { data } = await axios.get(NEXRAY, {
    params: { url: megaUrl },
    timeout: 60000,
  });

  if (!data?.status ||
      !Array.isArray(data.result?.download_url) ||
      !data.result.download_url.length) {
    throw new Error("Nexray no pudo resolver el enlace MEGA");
  }

  return data.result;
}

// DESCARGA CON VERIFICACIÓN Y REANUDACIÓN

const sleep = ms => new Promise(r => setTimeout(r, ms));

function approxBytes(value) {
  const m = String(value || "")
    .trim()
    .match(/^([\d.,]+)\s*(B|KB|MB|GB|TB)?$/i);

  if (!m) return 0;

  const n = parseFloat(m[1].replace(",", "."));
  const units = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };

  return Number.isFinite(n)
    ? Math.floor(n * units[(m[2] || "B").toUpperCase()])
    : 0;
}

async function downloadFile(
  url,
  output,
  { minSize = 0, headers = {}, retries = 10 } = {}
) {
  let total = 0;
  let downloaded = 0;

  fs.writeFileSync(output, "");

  for (let attempt = 0; attempt <= retries; attempt++) {
    const reqHeaders = { "User-Agent": USER_AGENT, ...headers };
    if (downloaded > 0) reqHeaders.Range = `bytes=${downloaded}-`;

    let response;

    try {
      response = await axios.get(url, {
        responseType: "stream",
        timeout: 0,
        headers: reqHeaders,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        validateStatus: s => s === 200 || s === 206,
      });
    } catch (error) {
      if (attempt === retries) throw error;
      await sleep(1500);
      continue;
    }

    if (downloaded > 0 && response.status === 200) {
      response.data.destroy();
      downloaded = 0;
      fs.writeFileSync(output, "");
      continue;
    }

    const contentRange = String(response.headers["content-range"] || "")
      .match(/\/(\d+)$/);
    const contentLength = Number(response.headers["content-length"]) || 0;

    if (contentRange) total = Number(contentRange[1]);
    else if (contentLength) total = downloaded + contentLength;

    try {
      await pipeline(
        response.data,
        fs.createWriteStream(output, { flags: "a" })
      );
    } catch {
      // Conexión cortada: se reintenta desde donde quedó
    }

    downloaded = fs.statSync(output).size;

    const target = total || minSize;
    if (!target || downloaded >= target) break;

    await sleep(1000);
  }

  const finalSize = fs.statSync(output).size;
  const target = total || minSize;

  if (target && finalSize < target) {
    throw new Error(`Descarga incompleta: ${finalSize}/${target} bytes`);
  }

  return finalSize;
}

const MP4_BOXES = ["ftyp", "moov", "mdat", "free", "wide", "skip", "styp"];

function looksLikeMp4(file) {
  const fd = fs.openSync(file, "r");

  try {
    const buf = Buffer.alloc(12);
    fs.readSync(fd, buf, 0, 12, 0);
    return MP4_BOXES.includes(buf.toString("latin1", 4, 8));
  } finally {
    fs.closeSync(fd);
  }
}

function boxesLookValid(file) {
  const fd = fs.openSync(file, "r");

  try {
    const fileSize = fs.fstatSync(fd).size;
    const hdr = Buffer.alloc(16);
    let offset = 0;

    for (let i = 0; i < 4 && offset < fileSize; i++) {
      if (fs.readSync(fd, hdr, 0, 16, offset) < 8) return false;

      let boxSize = hdr.readUInt32BE(0);
      const type = hdr.toString("latin1", 4, 8);

      if (!/^[\x20-\x7e]{4}$/.test(type)) return false;

      if (boxSize === 1) boxSize = Number(hdr.readBigUInt64BE(8));
      else if (boxSize === 0) boxSize = fileSize - offset;

      if (boxSize < 8 || offset + boxSize > fileSize) return false;

      offset += boxSize;
    }

    return true;
  } finally {
    fs.closeSync(fd);
  }
}

async function decryptMegaFile(file, megaUrl) {
  const fragment = megaUrl.split("#")[1] || "";
  const raw = Buffer.from(
    fragment.replace(/-/g, "+").replace(/_/g, "/"),
    "base64"
  );

  if (raw.length !== 32) throw new Error("Clave MEGA inválida");

  const key = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) key[i] = raw[i] ^ raw[i + 16];

  const iv = Buffer.concat([raw.subarray(16, 24), Buffer.alloc(8)]);
  const decipher = crypto.createDecipheriv("aes-128-ctr", key, iv);

  const tmp = `${file}.dec`;

  await pipeline(
    fs.createReadStream(file),
    decipher,
    fs.createWriteStream(tmp)
  );

  fs.renameSync(tmp, file);
}

async function finalizeMega(file, megaUrl) {
  if (!looksLikeMp4(file)) {
    await decryptMegaFile(file, megaUrl);
  }

  return looksLikeMp4(file) && boxesLookValid(file);
}

const RAID_SECTOR = 16;
const RAID_LINES_PER_CHUNK = 65536;

function readFully(fd, buf, position) {
  let total = 0;

  while (total < buf.length) {
    const n = fs.readSync(fd, buf, total, buf.length - total, position + total);
    if (!n) break;
    total += n;
  }

  return total;
}

function combineRaid(dataParts, output) {
  const chunk = RAID_SECTOR * RAID_LINES_PER_CHUNK;
  const fds = dataParts.map(p => fs.openSync(p, "r"));
  const out = fs.openSync(output, "w");
  const bufs = dataParts.map(() => Buffer.alloc(chunk));
  const outBuf = Buffer.alloc(chunk * dataParts.length);

  try {
    for (let pos = 0; ; pos += chunk) {
      const read = fds.map((fd, k) => readFully(fd, bufs[k], pos));

      if (!Math.max(...read)) break;

      let outLen = 0;
      let done = false;

      for (let start = 0; start < chunk && !done; start += RAID_SECTOR) {
        for (let k = 0; k < dataParts.length; k++) {
          const n = Math.min(RAID_SECTOR, read[k] - start);

          if (n <= 0) {
            done = true;
            break;
          }

          bufs[k].copy(outBuf, outLen, start, start + n);
          outLen += n;

          if (n < RAID_SECTOR) {
            done = true;
            break;
          }
        }
      }

      fs.writeSync(out, outBuf, 0, outLen);

      if (done) break;
    }
  } finally {
    fds.forEach(fd => fs.closeSync(fd));
    fs.closeSync(out);
  }
}

async function assembleRaid(parts, output, megaUrl) {
  for (const parityIndex of [0, parts.length - 1]) {
    combineRaid(parts.filter((_, i) => i !== parityIndex), output);

    if (await finalizeMega(output, megaUrl)) return;
  }

  throw new Error("No se pudo reconstruir el archivo MEGA");
}

async function downloadRaid(urls, output, megaUrl) {
  const parts = urls.map((_, i) => `${output}.part${i}`);

  try {
    await Promise.all(urls.map((url, i) => downloadFile(url, parts[i])));
    await assembleRaid(parts, output, megaUrl);
  } finally {
    for (const p of parts) {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  }
}

async function probeSize(url) {
  try {
    const response = await axios.get(url, {
      headers: { "User-Agent": USER_AGENT, Range: "bytes=0-0" },
      timeout: 20000,
      responseType: "stream",
      validateStatus: s => s === 200 || s === 206,
    });

    response.data.destroy();

    const m = String(response.headers["content-range"] || "")
      .match(/\/(\d+)$/);

    return m ? Number(m[1]) : Number(response.headers["content-length"]) || 0;
  } catch {
    return 0;
  }
}

async function downloadMirrors(urls, output, minSize, megaUrl) {
  let lastError;

  for (const url of urls) {
    try {
      const size = await downloadFile(url, output, { minSize });

      if (!size) throw new Error("Archivo vacío");

      if (!(await finalizeMega(output, megaUrl))) {
        throw new Error("No se pudo descifrar el archivo MEGA");
      }

      return;
    } catch (error) {
      lastError = error;

      if (fs.existsSync(output)) {
        fs.unlinkSync(output);
      }
    }
  }

  throw new Error(
    `Fallaron los enlaces de descarga: ${lastError?.message}`
  );
}

// RESOLVER Y DESCARGAR MEGA (Vía Nexray / CloudRAID)

export async function downloadMega(
  megaUrl,
  {
    outputDir = "./downloads",
    filename = null,
  } = {}
) {
  const info = await resolveMega(megaUrl);

  if (info.mimetype !== "video/mp4") {
    throw new Error("El archivo no es un MP4");
  }

  fs.mkdirSync(outputDir, { recursive: true });

  const safeName = path.basename(
    filename || info.filename || "anime.mp4"
  ).replace(/[^a-zA-Z0-9._-]/g, "_");

  const output = path.join(outputDir, safeName);

  const minSize = Math.floor(approxBytes(info.filesize) * 0.99);
  const urls = info.download_url;

  let raid = false;

  if (urls.length === 6) {
    const partSize = await probeSize(urls[0]);
    raid = !minSize || !partSize || partSize < minSize * 0.6;
  }

  try {
    if (raid) {
      await downloadRaid(urls, output, megaUrl);
    } else {
      await downloadMirrors(urls, output, minSize, megaUrl);
    }
  } catch (error) {
    if (fs.existsSync(output)) fs.unlinkSync(output);
    throw error;
  }

  const size = fs.statSync(output).size;

  if (minSize && size < minSize) {
    fs.unlinkSync(output);
    throw new Error(`Archivo incompleto: ${size}/${minSize} bytes`);
  }

  return {
    success: true,
    file: output,
    filename: safeName,
    filesize: info.filesize,
    size,
    mimetype: info.mimetype,
  };
}

// DESCARGA DE MEGA PROPIA CON megajs (Scraper propio sin depender de APIs de terceros)

export async function downloadMegaNative(
  megaUrl,
  {
    outputDir = "./downloads",
    filename = null,
  } = {}
) {
  if (!MEGA_RE.test(megaUrl)) {
    throw new Error("Enlace MEGA inválido");
  }

  const file = MegaFile.fromURL(megaUrl);
  await file.loadAttributes();

  if (file.directory) {
    throw new Error("El enlace es una carpeta de MEGA, no un archivo");
  }

  fs.mkdirSync(outputDir, { recursive: true });

  const safeName = path.basename(
    filename || file.name || "anime.mp4"
  ).replace(/[^a-zA-Z0-9._-]/g, "_");

  const output = path.join(outputDir, safeName);
  const stream = file.download();

  await pipeline(stream, fs.createWriteStream(output));

  const size = fs.statSync(output).size;
  return {
    success: true,
    file: output,
    filename: safeName,
    filesize: `${(size / (1024 * 1024)).toFixed(2)} MB`,
    size,
    mimetype: "video/mp4",
  };
}

// Descarga híbrida de MEGA: intenta scraper propio con megajs primero, luego Nexray/CloudRAID
export async function downloadMegaHybrid(megaUrl, opts = {}) {
  try {
    return await downloadMegaNative(megaUrl, opts);
  } catch (errNative) {
    console.warn("[MEGA Scraper Propio] Falló o no disponible, intentando con Nexray / CloudRAID:", errNative?.message);
    return await downloadMega(megaUrl, opts);
  }
}

// DESCARGA POR NOMBRE: "frieren 1"

export function parseDescarga(texto) {
  const m = clean(texto).match(/^(?:descargar\s+)?(.+?)\s+(\d+)$/i);

  if (!m) throw new Error("Formato: <anime> <episodio>. Ej: frieren 1");

  return { query: m[1], episode: Number(m[2]) };
}

export async function downloadByName(
  texto,
  { outputDir = "./downloads" } = {}
) {
  const { query, episode } = parseDescarga(texto);

  // 1. Buscar el anime
  const results = await searchAnime(query);

  if (!results.length) throw new Error(`No encontré "${query}"`);

  // El título más corto suele ser la serie principal
  const anime = [...results].sort(
    (a, b) => a.title.length - b.title.length
  )[0];

  // 2. Entrar al episodio y sacar los enlaces MEGA
  const links = await getMegaLinks(anime.slug, episode);

  if (!links.length) {
    throw new Error(
      `${anime.title} episodio ${episode}: no hay enlaces MEGA`
    );
  }

  // SUB primero, DUB después
  links.sort(
    (a, b) => (a.language === "SUB" ? 0 : 1) - (b.language === "SUB" ? 0 : 1)
  );

  const filename = `${anime.slug}-${String(episode).padStart(2, "0")}.mp4`;
  let lastError;

  for (const link of links) {
    try {
      const file = await downloadMegaHybrid(link.url, { outputDir, filename });

      return {
        anime: anime.title,
        slug: anime.slug,
        episode,
        language: link.language,
        ...file,
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw new Error(`Fallaron todos los enlaces MEGA: ${lastError?.message}`);
}

// DESCARGA DIRECTA MP4/HLS

export async function downloadEpisode(
  episodeUrl,
  {
    outputDir = "./downloads",
    filename = "episode.mp4",
  } = {}
) {
  const { sources } = await getEpisodeSources(episodeUrl);

  const source =
    sources.find(s => s.type === "mp4") ||
    sources.find(s => s.type === "hls");

  if (!source) {
    throw new Error("No hay fuente MP4/HLS directa disponible");
  }

  fs.mkdirSync(outputDir, { recursive: true });

  const safeName = path.basename(filename).replace(
    /[^a-zA-Z0-9._-]/g, "_"
  );

  const output = path.join(outputDir, safeName);

  try {
    if (source.type === "mp4") {
      await downloadFile(source.url, output, {
        headers: { Referer: source.referer || episodeUrl },
      });
    } else {
      await new Promise((resolve, reject) => {
        const ffmpeg = spawn("ffmpeg", [
          "-y",
          "-i", source.url,
          "-c", "copy",
          output,
        ]);

        ffmpeg.on("error", reject);
        ffmpeg.on("close", code =>
          code === 0
            ? resolve()
            : reject(new Error(`FFmpeg: ${code}`))
        );
      });
    }

    if (!fs.existsSync(output) || !fs.statSync(output).size) {
      throw new Error("Archivo vacío");
    }

    return {
      success: true,
      file: output,
      size: fs.statSync(output).size,
    };
  } catch (error) {
    if (fs.existsSync(output)) fs.unlinkSync(output);
    throw error;
  }
}

// HANDLER PRINCIPAL (Estructura original conservada)

const handler = async (m, { conn, text, args }) => {
  if (!text) {
    await conn.sendMessage(m.chat, { react: { text: '⚠️', key: m.key } });
    return m.reply('《✧》 Ingresa el nombre del anime que deseas buscar.');
  }

  if (text.includes('ep:')) {
    const searchQuery = text.replace(/ep:\d+/g, '').trim();
    await conn.sendMessage(m.chat, { react: { text: '🔄', key: m.key } });
    return m.reply(`Por favor, usa solo el nombre del anime para la búsqueda, y luego selecciona el episodio con los botones.\n\nEjemplo: *.anime ${searchQuery}*`);
  }

  try {
    await conn.sendMessage(m.chat, { react: { text: '🔎', key: m.key } });

    // Si el usuario especificó directamente anime y episodio (ej: .anime frieren 1)
    let directDescarga = null;
    try {
      directDescarga = parseDescarga(text);
    } catch {}

    if (directDescarga) {
      m.reply(`⏳ Buscando y descargando episodio ${directDescarga.episode} de "${directDescarga.query}"...`);
      try {
        const dlResult = await downloadByName(text);
        if (dlResult && dlResult.file && fs.existsSync(dlResult.file)) {
          const stats = fs.statSync(dlResult.file);
          const caption = `🎬 *${dlResult.anime}*\n📺 Episodio ${dlResult.episode}\n🗣️ Idioma: ${dlResult.language || 'N/A'}\n📦 Tamaño: ${dlResult.filesize || `${(stats.size / (1024 * 1024)).toFixed(2)} MB`}`;

          try {
            if (stats.size <= 100 * 1024 * 1024) {
              await conn.sendMessage(
                m.chat,
                {
                  video: fs.readFileSync(dlResult.file),
                  fileName: dlResult.filename || `${dlResult.slug}-ep${dlResult.episode}.mp4`,
                  mimetype: 'video/mp4',
                  caption
                },
                { quoted: m }
              );
            } else {
              await conn.sendMessage(
                m.chat,
                {
                  document: fs.readFileSync(dlResult.file),
                  fileName: dlResult.filename || `${dlResult.slug}-ep${dlResult.episode}.mp4`,
                  mimetype: 'video/mp4',
                  caption
                },
                { quoted: m }
              );
            }
            await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
          } finally {
            if (fs.existsSync(dlResult.file)) {
              try { fs.unlinkSync(dlResult.file); } catch {}
            }
          }
          return;
        }
      } catch (errDirect) {
        console.warn('[anime-direct-dl] Falló descarga directa, continuando a catálogo:', errDirect?.message);
      }
    }

    // Búsqueda en catálogo
    const searchResults = await searchAnime(text);
    if (!searchResults || !searchResults.length) {
      await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
      return m.reply('❏ No se encontró el anime.');
    }

    const firstResult = searchResults[0];
    let fullInfo = null;
    try {
      fullInfo = await getAnimeInfo(firstResult.slug);
    } catch {}

    const anime = {
      status: true,
      url: firstResult.url,
      slug: firstResult.slug,
      title: fullInfo?.title || firstResult.title,
      type: fullInfo?.type || firstResult.type || 'Anime',
      image: fullInfo?.poster || firstResult.cover,
      description: fullInfo?.synopsis || firstResult.synopsis || null,
      episodios: fullInfo?.episodes?.length || 0,
      episodesList: (fullInfo?.episodes || []).map(ep => ({ num: ep.number, url: ep.url })),
      searchQuery: text,
      year: fullInfo?.year || null,
      season: fullInfo?.season || null,
      statusStr: fullInfo?.status || null,
      genres: fullInfo?.genres || [],
    };

    const searchId = Date.now().toString();
    global.animeSearches = global.animeSearches || {};

    global.animeSearches[searchId] = {
      ...anime,
      timestamp: Date.now()
    };

    Object.keys(global.animeSearches || {}).forEach(id => {
      if (Date.now() - (global.animeSearches[id]?.timestamp || 0) > 10 * 60 * 1000) {
        delete global.animeSearches[id];
      }
    });

    const displayEpisodes = anime.episodesList.slice(0, 10);

    const episodeButtons = displayEpisodes.map(ep => ({
      buttonId: `ep_${searchId}_${ep.num}`, 
      buttonText: { displayText: `📺 Ep ${ep.num}` },
      type: 1
    }));

    const actionButtons = [
      { buttonId: `info_${searchId}`, buttonText: { displayText: 'ℹ️ Más Info' }, type: 1 },
      { buttonId: `list_${searchId}`, buttonText: { displayText: '📋 Lista Completa' }, type: 1 }
    ];

    const info = `
🎬 *${anime.title}*

📁 *Tipo:* ${anime.type}
📊 *Episodios Totales:* ${anime.episodios}
📝 *Descripción:* ${anime.description ? anime.description.slice(0, 100) + (anime.description.length > 100 ? '...' : '') : 'Sin descripción'}

🎯 *Selecciona un episodio para descargar:*
`.trim();

    if (anime.image) {
      try {
        const thumbRes = await axios.get(anime.image, { responseType: 'arraybuffer', timeout: 10000 });
        if (thumbRes.status === 200) {
          const thumb = Buffer.from(thumbRes.data);
          await conn.sendMessage(m.chat, {
            image: thumb,
            caption: info,
            footer: `Episodios 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Expira en 10 min`,
            buttons: [...episodeButtons, ...actionButtons],
            headerType: 4
          }, { quoted: m });
        } else {
          await conn.sendMessage(m.chat, {
            text: info,
            footer: `Episodios 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Expira en 10 min`,
            buttons: [...episodeButtons, ...actionButtons],
          }, { quoted: m });
        }
      } catch {
        await conn.sendMessage(m.chat, {
          text: info,
          footer: `Episodios 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Expira en 10 min`,
          buttons: [...episodeButtons, ...actionButtons],
        }, { quoted: m });
      }
    } else {
      await conn.sendMessage(m.chat, {
        text: info,
        footer: `Episodios 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Expira en 10 min`,
        buttons: [...episodeButtons, ...actionButtons],
      }, { quoted: m });
    }

    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });

  } catch (e) {
    console.error('[anime-search] Error:', e);
    await conn.sendMessage(m.chat, { react: { text: '💥', key: m.key } });
    m.reply('💥 Error al buscar el anime. Intenta de nuevo.');
  }
};

handler.before = async (m, { conn }) => {
  let id = m.message?.buttonsResponseMessage?.selectedButtonId ||
           m.message?.templateButtonReplyMessage?.selectedId ||
           m.text || '';

  if (typeof id === 'string' && id.startsWith('{')) {
    try {
      const parsed = JSON.parse(id);
      id = parsed.id || parsed.selectedId || id;
    } catch {}
  }

  if (!id || typeof id !== 'string') return;

  try {
    if (id.startsWith('ep_')) {
      const parts = id.split('_');
      if (parts.length < 3) return;

      const searchId = parts[1];
      const epNum = parseInt(parts[2]);

      const animeData = global.animeSearches?.[searchId];
      if (!animeData) {
        return m.reply('⚠️ La búsqueda ha expirado. Busca el anime de nuevo.');
      }

      await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } });
      m.reply(`⏳ Obteniendo episodio ${epNum} de ${animeData.title}...`);

      const { sources, downloads } = await getEpisodeSources(animeData.slug, epNum);

      // 1. Probar fuente directa MP4 / HLS si existe
      const directSource = sources.find(s => s.type === "mp4" || s.type === "hls");
      if (directSource && directSource.type === "mp4") {
        try {
          await conn.sendMessage(
            m.chat,
            {
              video: { url: directSource.url },
              fileName: `${animeData.title} - Ep ${epNum}.mp4`,
              mimetype: 'video/mp4',
              caption: `🎬 *${animeData.title}*\n📺 Episodio ${epNum}`
            },
            { quoted: m }
          );
          await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
          return;
        } catch (directErr) {
          console.warn('[anime-ep] Error enviando video directo, probando alternativas:', directErr?.message);
        }
      }

      // 2. Probar enlaces MEGA con scraper propio (megajs) + fallback a Nexray/CloudRAID
      const megaLinks = downloads.filter(d => d.server === "Mega" && MEGA_RE.test(d.url));
      if (megaLinks.length > 0) {
        megaLinks.sort((a, b) => (a.language === "SUB" ? 0 : 1) - (b.language === "SUB" ? 0 : 1));
        const filename = `${animeData.slug}-${String(epNum).padStart(2, "0")}.mp4`;
        let downloadedFile = null;

        for (const link of megaLinks) {
          try {
            downloadedFile = await downloadMegaHybrid(link.url, { filename });
            if (downloadedFile?.file && fs.existsSync(downloadedFile.file)) break;
          } catch (megaErr) {
            console.warn('[anime-ep] Error descargando link MEGA:', megaErr?.message);
          }
        }

        if (downloadedFile?.file && fs.existsSync(downloadedFile.file)) {
          try {
            const stats = fs.statSync(downloadedFile.file);
            const caption = `🎬 *${animeData.title}*\n📺 Episodio ${epNum}\n🗣️ Idioma: ${downloadedFile.language || 'N/A'}\n📦 Tamaño: ${downloadedFile.filesize || `${(stats.size / (1024 * 1024)).toFixed(2)} MB`}`;

            if (stats.size <= 100 * 1024 * 1024) {
              await conn.sendMessage(
                m.chat,
                {
                  video: fs.readFileSync(downloadedFile.file),
                  fileName: downloadedFile.filename || `${animeData.slug}-ep${epNum}.mp4`,
                  mimetype: 'video/mp4',
                  caption
                },
                { quoted: m }
              );
            } else {
              await conn.sendMessage(
                m.chat,
                {
                  document: fs.readFileSync(downloadedFile.file),
                  fileName: downloadedFile.filename || `${animeData.slug}-ep${epNum}.mp4`,
                  mimetype: 'video/mp4',
                  caption
                },
                { quoted: m }
              );
            }
            await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
            return;
          } finally {
            if (fs.existsSync(downloadedFile.file)) {
              try { fs.unlinkSync(downloadedFile.file); } catch {}
            }
          }
        }
      }

      // 3. Si no se pudo descargar el archivo completo o excede límites, ofrecer enlaces
      if (downloads.length > 0) {
        let msg = `🎬 *${animeData.title}*\n📺 Episodio ${epNum}\n\n`;
        msg += `🔗 *Enlaces de descarga disponibles:*\n\n`;
        downloads.forEach(d => {
          msg += `🔹 *${d.server}* (${d.language || 'N/A'}): ${d.url}\n`;
        });
        await conn.sendMessage(m.chat, { text: msg }, { quoted: m });
        await conn.sendMessage(m.chat, { react: { text: '🔗', key: m.key } });
        return;
      }

      return m.reply('⚠️ No se encontraron fuentes ni enlaces de descarga para este episodio.');
    }

    if (id.startsWith('info_')) {
      const searchId = id.replace('info_', '');
      const animeData = global.animeSearches?.[searchId];

      if (!animeData) {
        return m.reply('⚠️ La búsqueda ha expirado.');
      }

      const detailedInfo = `
🎬 INFORMACIÓN DETALLADA

📌 *Título:* ${animeData.title}
📁 *Tipo:* ${animeData.type}
📅 *Año:* ${animeData.year || 'N/A'}
🍂 *Temporada:* ${animeData.season || 'N/A'}
📊 *Estado:* ${animeData.statusStr || 'N/A'}
🏷️ *Géneros:* ${animeData.genres?.join(', ') || 'N/A'}
📊 *Episodios Totales:* ${animeData.episodios}
📝 *Descripción Completa:*
${animeData.description || 'Sin descripción disponible'}

🌐 *URL:* ${animeData.url}
🖼️ *Imagen:* ${animeData.image || 'No disponible'}
`.trim();

      await conn.sendMessage(m.chat, { text: detailedInfo }, { quoted: m });
    }

    if (id.startsWith('list_')) {
      const searchId = id.replace('list_', '');
      const animeData = global.animeSearches?.[searchId];

      if (!animeData) {
        return m.reply('⚠️ La búsqueda ha expirado.');
      }

      const allEpisodes = animeData.episodesList.map(ep => ep.num);

      let episodeList = `📋 *LISTA COMPLETA DE EPISODIOS*\n\n`;
      episodeList += `🎬 *${animeData.title}*\n`;
      episodeList += `📊 Total: ${allEpisodes.length} episodios\n\n`;

      for (let i = 0; i < allEpisodes.length; i += 10) {
        const chunk = allEpisodes.slice(i, i + 10);
        episodeList += `📁 Episodios ${i + 1}-${i + chunk.length}: ${chunk.join(', ')}\n`;
      }

      episodeList += `\n💡 Por favor, usa los botones del menú de búsqueda para seleccionar y descargar.`;

      await conn.sendMessage(m.chat, { text: episodeList }, { quoted: m });
    }

  } catch (e) {
    console.error('[anime-buttons] Error:', e);
    m.reply('💥 Error al procesar tu selección: ' + (e.message || e));
  }
};

handler.command = ['anime', 'animedl'];
handler.tags = ['descargas'];
handler.help = ['anime <nombre> '];

export default handler;
