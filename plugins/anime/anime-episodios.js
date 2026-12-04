// echo por michigelybam -michis proyecto
// descargas de mega integradas con scraper propio (megajs) + nexray / CloudRAID fallback
// Edición navideña Shadow Garden con optimización de memoria y envío en documento estilo ytmp4doc

import axios from "axios";
import * as cheerio from "cheerio";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { File as MegaFile } from "megajs";
import { prepareWAMessageMedia } from "@whiskeysockets/baileys";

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

function cleanName(name) {
  return String(name || "Shadow_Anime").replace(/[^\w\s-_.]/gi, "").substring(0, 60);
}

function cleanDownloadsDir() {
  try {
    const dir = "./downloads";
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const full = path.join(dir, file);
        try { fs.unlinkSync(full); } catch {}
      }
    }
  } catch {}
}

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

  const tokens = q.split(" ").filter(w => w.length > 1);
  const stopWords = new Set(["the", "de", "la", "el", "los", "las", "un", "una", "in", "on", "at", "to", "for", "of", "and", "y", "no"]);
  const keyTokens = tokens.filter(t => !stopWords.has(t));
  const searchTokens = keyTokens.length > 0 ? keyTokens : tokens;

  // 1. Probar si el texto ingresado es un slug directo
  const potentialSlug = q.replace(/[^a-z0-9-]/g, "");
  if (potentialSlug && potentialSlug.length > 3 && !potentialSlug.includes(" ")) {
    try {
      const directInfo = await getAnimeInfo(potentialSlug);
      if (directInfo && directInfo.title) {
        return [{
          slug: directInfo.slug,
          title: directInfo.title,
          type: directInfo.type || 'Anime',
          cover: directInfo.poster || directInfo.backdrop,
          synopsis: directInfo.synopsis || '',
          url: directInfo.url,
          seasons: directInfo.seasons || [],
          episodes: directInfo.episodes || []
        }];
      }
    } catch {}
  }

  // 2. Búsqueda en catálogo directo de AnimeAV1
  try {
    const $ = await loadPage(
      `/catalogo?search=${encodeURIComponent(query)}`
    );

    const cards = parseAnimeCards($);
    if (cards.length) {
      const wantsSeason2 = /2|segunda|second/i.test(q);

      cards.forEach((c, index) => {
        let score = 100 - index;
        const titleLow = c.title.toLowerCase();
        const slugLow = c.slug.toLowerCase();
        const synLow = (c.synopsis || "").toLowerCase();

        searchTokens.forEach(t => {
          if (titleLow.includes(t)) score += 50;
          if (slugLow.includes(t)) score += 40;
          if (synLow.includes(t)) score += 20;
        });

        const isS2 = /2nd|season\s*2|temporada\s*2/i.test(titleLow) || /2nd/i.test(slugLow);
        if (!wantsSeason2 && isS2) score -= 15;
        if (wantsSeason2 && isS2) score += 30;

        c._score = score;
      });

      cards.sort((a, b) => b._score - a._score);
      return cards;
    }
  } catch (err) {
    console.warn('[searchAnime] Error en búsqueda directa:', err?.message);
  }

  // Fallback si la búsqueda directa no trajo nada: paginar el catálogo
  const matches = item =>
    searchTokens.every(t =>
      (item.title && item.title.toLowerCase().includes(t)) ||
      (item.slug && item.slug.toLowerCase().includes(t)) ||
      (item.synopsis && item.synopsis.toLowerCase().includes(t))
    );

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

// INFORMACIÓN COMPLETA Y TEMPORADAS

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

  const seasons = [];
  const seenSeasons = new Set([slug]);
  $("a[href*='/media/']").each((_, a) => {
    const parsedRel = slugFromHref($(a).attr("href"));
    if (parsedRel && parsedRel.slug && parsedRel.episode === null && !seenSeasons.has(parsedRel.slug)) {
      seenSeasons.add(parsedRel.slug);
      let sTitle = clean($(a).text()).replace(/^Ver\s+/i, "");
      if (!sTitle || sTitle === "Ver ahora" || sTitle.length < 2) {
        sTitle = clean($(a).attr("title")) || clean(findCard($, a, "h3, h2").find("h3, h2").text()) || parsedRel.slug;
      }
      seasons.push({
        slug: parsedRel.slug,
        title: sTitle,
        url: `${BASE}/media/${parsedRel.slug}`
      });
    }
  });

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
    seasons,
  };
}

// FUENTES Y DESCARGAS DE EPISODIOS (Extrae todos los servidores y enlaces directos)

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
    downloads.push({ server, language, url: finalUrl });
  }

  function addEmbed(url, server = "Embed") {
    const finalUrl = abs(url, episodeUrl);
    if (finalUrl && !embeds.some(e => e.url === finalUrl)) {
      embeds.push({ server, url: finalUrl });
    }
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

  // 1. Extraer del JSON incrustado de SvelteKit
  const serverUrlRegex = /\{server:\s*"([^"]+)",url:\s*"([^"]+)"\}/g;
  let sm;
  while ((sm = serverUrlRegex.exec(data)) !== null) {
    const sName = sm[1];
    const sUrl = sm[2];
    if (sUrl.includes("mega.nz") || sUrl.includes("1fichier") || (sUrl.includes("mp4upload.com/") && !sUrl.includes("embed-"))) {
      addDownload(sUrl, sName);
    } else {
      addEmbed(sUrl, sName);
    }
  }

  // 2. Extraer del DOM
  $("a[href], iframe[src], video[src], source[src]").each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const url = $(el).attr("href") || $(el).attr("src");
    if (!url) return;

    const text = clean($(el).text() + " " + $(el).attr("title") + " " + $(el).attr("class"));

    if (/mega\.nz\/file\//i.test(url)) {
      addDownload(url, "Mega", /dub/i.test(text) ? "DUB" : "SUB");
    } else if (/1fichier/i.test(url)) {
      addDownload(url, "1Fichier");
    } else if (/transferit/i.test(url)) {
      addDownload(url, "TransferIt");
    } else if (/mp4upload/i.test(url)) {
      if (url.includes("embed-")) addEmbed(url, "MP4Upload");
      else addDownload(url, "MP4Upload");
    } else if (tag === "iframe") {
      addEmbed(url);
    } else {
      addSource(url, episodeUrl);
    }
  });

  // 3. Buscar enlaces MEGA declarados en el HTML crudo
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

  // 4. Extraer enlace MP4 directo de MP4Upload para streaming ultra rápido
  let directMp4 = null;
  const mp4Embed = embeds.find(e => e.server === "MP4Upload" || e.url.includes("mp4upload.com/embed-"));
  if (mp4Embed) {
    try {
      const embedRes = await axios.get(mp4Embed.url, {
        headers: { "Referer": BASE, "User-Agent": USER_AGENT },
        timeout: 6000
      });
      const match = embedRes.data.match(/https?:\/\/[a-zA-Z0-9.:-]+\/d\/[a-zA-Z0-9_-]+\/video\.mp4/);
      if (match) {
        directMp4 = match[0];
        sources.unshift({ url: directMp4, type: "mp4", referer: "https://www.mp4upload.com/" });
      }
    } catch {}
  }

  return {
    episodeUrl,
    sources,
    embeds,
    downloads,
    directMp4,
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
      // Conexión cortada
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

// DESCARGA DE MEGA EN MEMORIA BUFFER (Sin tocar disco para evitar ENOSPC)

export async function downloadMegaBuffer(megaUrl) {
  if (!MEGA_RE.test(megaUrl)) {
    throw new Error("Enlace MEGA inválido");
  }

  const file = MegaFile.fromURL(megaUrl);
  await file.loadAttributes();

  if (file.directory) {
    throw new Error("El enlace es una carpeta de MEGA, no un archivo");
  }

  const buffer = await file.downloadBuffer();
  const size = buffer.length;

  return {
    success: true,
    buffer,
    filename: file.name || "anime.mp4",
    filesize: `${(size / (1024 * 1024)).toFixed(2)} MB`,
    size,
    mimetype: "video/mp4",
  };
}

// DESCARGA DE MEGA A DISCO CON megajs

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

// Descarga híbrida de MEGA (Primero en memoria buffer para evitar ENOSPC, luego disco/Nexray)
export async function downloadMegaHybrid(megaUrl, opts = {}) {
  // 1. Intentar descargar en buffer (RAM) directamente para velocidad máxima y 0 uso de disco
  try {
    return await downloadMegaBuffer(megaUrl);
  } catch (errBuffer) {
    console.warn("[MEGA Buffer] No se pudo descargar en buffer:", errBuffer?.message);
  }

  // 2. Intentar streaming a disco con megajs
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

// HELPER: ENVÍO DE DOCUMENTO DE VIDEO IDÉNTICO A YTMP4DOC (dls-playdocs.js)
export async function sendAnimeDocument(conn, m, { directUrl, buffer, file, animeTitle, epNum, image }) {
  const fileTitle = cleanName(`${animeTitle} - Ep ${epNum}`);

  let mini = null;
  if (image) {
    try {
      const tr = await axios.get(image, { responseType: "arraybuffer", timeout: 5000 });
      if (tr.status === 200) mini = Buffer.from(tr.data);
    } catch {}
  }
  if (!mini) {
    try {
      const defThumb = await fetch("https://i.ibb.co/7twWLLSw/ecba6992f3b1.jpg", { signal: AbortSignal.timeout(5000) });
      if (defThumb.ok) mini = Buffer.from(await defThumb.arrayBuffer());
    } catch {}
  }

  // 1. Envío directo por URL (Estilo ytmp4doc - Baileys streamea directamente a WhatsApp)
  if (directUrl) {
    try {
      await conn.sendMessage(
        m.chat,
        {
          document: { url: directUrl },
          mimetype: "video/mp4",
          fileName: `${fileTitle}.mp4`,
          jpegThumbnail: mini,
          title: `${animeTitle} - Ep ${epNum}`
        },
        { quoted: m }
      );
      await conn.sendMessage(
        m.chat,
        { text: `✅ *Descarga completada:* ${animeTitle} - Capítulo ${epNum} 🎄` },
        { quoted: m }
      );
      return true;
    } catch (errUrl) {
      console.warn("[ANIME DOC] Envío por URL falló, descargando buffer como fallback:", errUrl?.message);
    }
  }

  // 2. Envío por Buffer o Archivo local
  let contentBuf = buffer;
  if (!contentBuf && file && fs.existsSync(file)) {
    try {
      contentBuf = fs.readFileSync(file);
    } catch {}
  }

  if (!contentBuf && directUrl) {
    try {
      const res = await axios.get(directUrl, {
        headers: { Referer: "https://www.mp4upload.com/", "User-Agent": USER_AGENT },
        responseType: "arraybuffer",
        timeout: 90000,
        maxContentLength: 250 * 1024 * 1024
      });
      if (res.status === 200 && res.data?.length > 0) {
        contentBuf = Buffer.from(res.data);
      }
    } catch (errBuf) {
      console.warn("[ANIME DOC] Falló descarga buffer directo:", errBuf?.message);
    }
  }

  if (contentBuf && contentBuf.length > 0) {
    await conn.sendMessage(
      m.chat,
      {
        document: contentBuf,
        mimetype: "video/mp4",
        fileName: `${fileTitle}.mp4`,
        jpegThumbnail: mini,
        title: `${animeTitle} - Ep ${epNum}`
      },
      { quoted: m }
    );
    await conn.sendMessage(
      m.chat,
      { text: `✅ *Descarga completada:* ${animeTitle} - Capítulo ${epNum} 🎄` },
      { quoted: m }
    );
    return true;
  }

  return false;
}

// HELPER: EXTRACCIÓN ROBUSTA DE ID EN MENSAJES INTERACTIVOS
export function extractInteractiveId(m) {
  let id = m.message?.buttonsResponseMessage?.selectedButtonId ||
           m.message?.templateButtonReplyMessage?.selectedId ||
           m.message?.listResponseMessage?.singleSelectReply?.selectedRowId ||
           "";

  const native = m.message?.interactiveResponseMessage?.nativeFlowResponseMessage;
  if (native?.paramsJson) {
    try {
      let params = typeof native.paramsJson === "string" ? JSON.parse(native.paramsJson) : native.paramsJson;
      id = id || params?.id || params?.selectedRowId || params?.selected_row_id || "";
      if (params?.response_json) {
        let nested = params.response_json;
        if (typeof nested === "string") {
          try { nested = JSON.parse(nested); } catch {}
        }
        id = id || nested?.id || nested?.selectedRowId || nested?.selected_row_id || "";
      }
    } catch {}
  }

  if (!id && typeof m.text === "string") {
    let t = m.text.trim();
    if (t.startsWith("{")) {
      try {
        let parsed = JSON.parse(t);
        id = parsed?.id || parsed?.selectedRowId || parsed?.selected_row_id || "";
        if (parsed?.response_json) {
          let nested = parsed.response_json;
          if (typeof nested === "string") {
            try { nested = JSON.parse(nested); } catch {}
          }
          id = id || nested?.id || nested?.selectedRowId || nested?.selected_row_id || "";
        }
      } catch {}
    }
    if (!id) id = t;
  }

  return (id || "").trim();
}

export async function downloadByName(
  texto,
  { outputDir = "./downloads" } = {}
) {
  const { query, episode } = parseDescarga(texto);

  // 1. Buscar el anime
  const results = await searchAnime(query);

  if (!results.length) throw new Error(`No encontré "${query}"`);

  const anime = results[0];

  // 2. Extraer fuentes y comprobar si hay enlace directo ultra rápido
  const sourcesData = await getEpisodeSources(anime.slug, episode);

  let buffer = null;
  if (sourcesData.directMp4) {
    try {
      const res = await axios.get(sourcesData.directMp4, {
        headers: { Referer: "https://www.mp4upload.com/", "User-Agent": USER_AGENT },
        responseType: "arraybuffer",
        timeout: 25000
      });
      if (res.status === 200 && res.data?.length > 0) {
        buffer = Buffer.from(res.data);
      }
    } catch {}
  }

  return {
    anime: anime.title,
    slug: anime.slug,
    episode,
    language: "SUB",
    buffer,
    directUrl: sourcesData.directMp4,
    downloads: sourcesData.downloads,
    image: anime.cover,
    size: buffer ? buffer.length : 0,
    filesize: buffer ? `${(buffer.length / (1024 * 1024)).toFixed(2)} MB` : "N/A",
    filename: `${anime.slug}-${String(episode).padStart(2, "0")}.mp4`
  };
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
    throw new Error("No hay fuentes directas compatibles");
  }

  cleanDownloadsDir();
  const output = path.join(outputDir, filename);

  try {
    if (source.type === "mp4") {
      await downloadFile(source.url, output, {
        headers: { Referer: source.referer || BASE },
      });
    } else {
      await new Promise((resolve, reject) => {
        const ffmpeg = spawn("ffmpeg", [
          "-y",
          "-headers", `User-Agent: ${USER_AGENT}\r\nReferer: ${source.referer || BASE}\r\n`,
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

// HANDLER PRINCIPAL (Menú Interactivo Navideño tipo menú principal)

const handler = async (m, { conn, text, args, usedPrefix }) => {
  if (!text) {
    await conn.sendMessage(m.chat, { react: { text: "⚠️", key: m.key } }).catch(() => null);
    return m.reply("🎄 *[NAVIDAD]* Por favor, ingresa el nombre de un anime para buscarlo.\n> Ejemplo: *" + usedPrefix + "anime The Eminence in Shadow* ❄️");
  }

  if (text.includes("ep:")) {
    const searchQuery = text.replace(/ep:\d+/g, "").trim();
    await conn.sendMessage(m.chat, { react: { text: "🔄", key: m.key } }).catch(() => null);
    return m.reply(`🎅 *[NAVIDAD]* Por favor, usa solo el nombre del anime para la búsqueda y selecciona el capítulo en el menú desplegable.\n\nEjemplo: *${usedPrefix}anime ${searchQuery}* ❄️`);
  }

  // Prevenir ejecución duplicada del comando anime (Validación por Message ID y Debounce guard)
  const msgId = m.key?.id || m.id;
  global.animeProcessedMessages = global.animeProcessedMessages || new Map();
  const now = Date.now();
  for (const [k, v] of global.animeProcessedMessages.entries()) {
    if (now - v > 120000) global.animeProcessedMessages.delete(k);
  }

  if (msgId && global.animeProcessedMessages.has(msgId)) {
    return;
  }

  const cleanQuery = (text || "").trim().toLowerCase();
  global.animeSearchLocks = global.animeSearchLocks || {};
  const searchLockKey = `${m.chat}_${cleanQuery}`;
  if (global.animeSearchLocks[searchLockKey] && (now - global.animeSearchLocks[searchLockKey] < 8000)) {
    return;
  }
  global.animeSearchLocks[searchLockKey] = now;
  if (msgId) global.animeProcessedMessages.set(msgId, now);

  cleanDownloadsDir();

  try {
    await conn.sendMessage(m.chat, { react: { text: "❄️", key: m.key } }).catch(() => null);

    // ¿El usuario especificó directamente anime y episodio? (ej: .anime frieren 1)
    let directDescarga = null;
    try {
      directDescarga = parseDescarga(text);
    } catch {}

    if (directDescarga) {
      await conn.sendMessage(
        m.chat,
        { text: `🎬 Preparando capítulo *${directDescarga.episode}* de *"${directDescarga.query}"* en documento (Shadow Anime)... 🎁` },
        { quoted: m }
      );

      try {
        const dlResult = await downloadByName(text);
        let sent = false;

        // 1. Envío directo estilo ytmp4doc por URL
        if (dlResult.directUrl) {
          sent = await sendAnimeDocument(conn, m, {
            directUrl: dlResult.directUrl,
            buffer: dlResult.buffer,
            animeTitle: dlResult.anime,
            epNum: dlResult.episode,
            image: dlResult.image
          });
        }

        // 2. Si no se pudo directo, intentar fuentes MEGA
        if (!sent) {
          const megaLinks = (dlResult.downloads || []).filter(
            d => d.server === "Mega" && MEGA_RE.test(d.url)
          );
          if (megaLinks.length > 0) {
            megaLinks.sort((a, b) => (a.language === "SUB" ? 0 : 1) - (b.language === "SUB" ? 0 : 1));
            for (const link of megaLinks) {
              try {
                const megaRes = await downloadMegaHybrid(link.url);
                if (megaRes?.buffer || megaRes?.file) {
                  sent = await sendAnimeDocument(conn, m, {
                    buffer: megaRes.buffer,
                    file: megaRes.file,
                    animeTitle: dlResult.anime,
                    epNum: dlResult.episode,
                    image: dlResult.image
                  });
                  if (sent) break;
                }
              } catch {}
            }
          }
        }

        if (sent) {
          await conn.sendMessage(m.chat, { react: { text: "🎁", key: m.key } }).catch(() => null);
          return;
        }

        // Si no se pudo enviar como documento, enviar los enlaces y TERMINAR (NUNCA caer en searchAnime)
        let msg = `╭───┈ 🎄 *SHADOW ANIME • NAVIDEÑO* 🎅\n`;
        msg += `│ ❄️ *Anime:* ${dlResult.anime}\n`;
        msg += `│ 📺 *Capítulo:* ${dlResult.episode}\n`;
        msg += `╰─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─\n\n`;
        if (dlResult.directUrl) msg += `⚡ *Enlace Directo:* ${dlResult.directUrl}\n\n`;
        if (dlResult.downloads?.length) {
          msg += `🎁 *Enlaces disponibles:* ❄️\n`;
          dlResult.downloads.forEach(d => { msg += `🔹 *${d.server}*: ${d.url}\n`; });
        }
        await conn.sendMessage(m.chat, { text: msg }, { quoted: m });
        return;
      } catch (errDirect) {
        await conn.sendMessage(m.chat, { text: `❌ No se pudo descargar el capítulo ${directDescarga.episode} de "${directDescarga.query}": ${errDirect?.message || errDirect}` }, { quoted: m });
        return;
      }
    }

    // Búsqueda inteligente en catálogo
    const searchResults = await searchAnime(text);
    if (!searchResults || !searchResults.length) {
      await conn.sendMessage(m.chat, { react: { text: "❌", key: m.key } }).catch(() => null);
      return m.reply("❏ ❄️ No se encontró ningún anime con ese nombre en esta Navidad.\n> Prueba buscando por otro título o palabras clave.");
    }

    const firstResult = searchResults[0];
    let fullInfo = null;
    try {
      fullInfo = await getAnimeInfo(firstResult.slug);
    } catch {
      fullInfo = firstResult;
    }

    const animeSlug = firstResult.slug;
    const animeTitle = fullInfo?.title || firstResult.title;
    const animeEpisodesList = (fullInfo?.episodes || []).map(ep => ({ num: ep.number, url: ep.url }));
    const animeSeasons = fullInfo?.seasons || [];

    const anime = {
      status: true,
      url: `${BASE}/media/${animeSlug}`,
      slug: animeSlug,
      title: animeTitle,
      type: fullInfo?.type || firstResult.type || "TV Anime",
      image: fullInfo?.poster || fullInfo?.backdrop || firstResult.cover,
      description: fullInfo?.synopsis || firstResult.synopsis || "Sin descripción disponible.",
      episodios: animeEpisodesList.length,
      genres: fullInfo?.genres || firstResult.genres || ["Anime"],
      season: fullInfo?.season || firstResult.season || "Especial Navideño",
      statusStr: fullInfo?.status || firstResult.status || "Emisión/Finalizado",
      episodesList: animeEpisodesList,
      seasonsList: animeSeasons
    };

    global.animeSearches = global.animeSearches || {};
    global.animeSearches[animeSlug] = anime;

    // Secciones para menú interactivo
    const sections = [];

    if (animeSeasons.length > 1) {
      sections.push({
        title: "🎄 TEMPORADAS DISPONIBLES 🎅",
        highlight_label: "TEMPORADAS",
        rows: animeSeasons.map(s => ({
          title: `🦌 ${s.title || `Temporada ${s.number}`}`.slice(0, 24),
          description: `Ver episodios de ${s.title || `Temporada ${s.number}`}`.slice(0, 60),
          id: `${usedPrefix}anime ${s.slug || animeSlug}`,
          rowId: `${usedPrefix}anime ${s.slug || animeSlug}`
        }))
      });
    }

    if (animeEpisodesList.length > 0) {
      const chunkSize = 20;
      for (let i = 0; i < animeEpisodesList.length; i += chunkSize) {
        const chunk = animeEpisodesList.slice(i, i + chunkSize);
        const startEp = chunk[0].num;
        const endEp = chunk[chunk.length - 1].num;
        sections.push({
          title: `🎁 CAPÍTULOS (${startEp} - ${endEp}) ❄️`,
          highlight_label: "🎄",
          rows: chunk.map(ep => ({
            title: `📺 Capítulo ${ep.num}`,
            description: `Descargar en Documento Capítulo ${ep.num} de ${animeTitle}`.slice(0, 60),
            id: `ep_${animeSlug}_${ep.num}`,
            rowId: `ep_${animeSlug}_${ep.num}`
          }))
        });
      }
    } else {
      sections.push({
        title: "🎁 CAPÍTULO 1 ❄️",
        highlight_label: "🎄",
        rows: [{
          title: "📺 Capítulo 1",
          description: `Descargar en Documento Capítulo 1 de ${animeTitle}`.slice(0, 60),
          id: `ep_${animeSlug}_1`,
          rowId: `ep_${animeSlug}_1`
        }]
      });
    }

    sections.push({
      title: "⛄ OPCIONES DEL ANIME 🌟",
      highlight_label: "INFO",
      rows: [
        {
          title: "ℹ️ Más Información",
          description: `Ver detalles completos de ${animeTitle}`.slice(0, 60),
          id: `info_${animeSlug}`,
          rowId: `info_${animeSlug}`
        },
        {
          title: "📋 Lista Completa",
          description: `Ver lista completa de los ${anime.episodios} capítulos`.slice(0, 60),
          id: `list_${animeSlug}`,
          rowId: `list_${animeSlug}`
        }
      ]
    });

    const infoNavidena = [
      `╭───┈ 🎄 *SHADOW ANIME • NAVIDEÑO* 🎅`,
      `│ ❄️ *Título:* ${anime.title}`,
      `│ 🎁 *Tipo:* ${anime.type}`,
      `│ ⛄ *Capítulos:* ${anime.episodios} episodios`,
      `│ 🦌 *Estado:* ${anime.statusStr || "Emisión/Finalizado"}`,
      `│ 🔔 *Temporada:* ${anime.season || "Especial Navideño"}`,
      `│ 🌟 *Géneros:* ${anime.genres.slice(0, 4).join(", ") || "Anime"}`,
      `╰─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─`,
      ``,
      `📝 *Sinopsis Navideña:*`,
      `${anime.description ? anime.description.slice(0, 280) + (anime.description.length > 280 ? "..." : "") : "Sin descripción disponible."}`,
      ``,
      `🎅 *Selecciona un capítulo o temporada en el menú desplegable para descargarlo en documento:* ❄️`
    ].join("\n");

    let media = null;
    if (anime.image) {
      try {
        const thumbRes = await axios.get(anime.image, { responseType: "arraybuffer", timeout: 10000 });
        if (thumbRes.status === 200 && typeof prepareWAMessageMedia === "function") {
          media = await prepareWAMessageMedia(
            { image: Buffer.from(thumbRes.data) },
            { upload: conn.waUploadToServer }
          );
        }
      } catch (errMedia) {
        media = null;
      }
    }

    const nativeFlowPayload = {
      body: { text: `🎄 *${anime.title}* 🎅` },
      footer: { text: infoNavidena },
      header: media ? {
        title: "❄️ ANIME NAVIDEÑO ⛄",
        subtitle: `🎬 ${anime.title} • 🎁 ${anime.episodios} Capítulos`,
        hasMediaAttachment: true,
        imageMessage: media.imageMessage
      } : undefined,
      nativeFlowMessage: {
        buttons: [
          {
            name: "single_select",
            buttonParamsJson: JSON.stringify({
              title: "🍿 Seleccionar Capítulo / Temporada",
              sections
            })
          },
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
              display_text: "ℹ️ Info Anime",
              id: `info_${animeSlug}`
            })
          },
          {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
              display_text: "📋 Lista Capítulos",
              id: `list_${animeSlug}`
            })
          }
        ],
        messageParamsJson: JSON.stringify({
          bottom_sheet: {
            list_title: `❄️ ${anime.title}`,
            button_title: "🎁 Menú de Capítulos",
            in_thread_buttons_limit: 2,
            divider_indices: [1, 2, 3, 999]
          }
        })
      },
      contextInfo: { mentionedJid: [m.sender], forwardingScore: 777, isForwarded: true }
    };

    // Si relayMessage está disponible, intentar enviar y terminar inmediatamente para evitar duplicados
    if (typeof conn.relayMessage === "function") {
      try {
        await conn.relayMessage(
          m.chat,
          { viewOnceMessage: { message: { interactiveMessage: nativeFlowPayload } } },
          { quoted: m }
        );
        await conn.sendMessage(m.chat, { react: { text: "🎁", key: m.key } }).catch(() => null);
        return;
      } catch (eRelay) {
        console.warn("[anime-relay] Falló relayMessage, usando fallback único:", eRelay?.message);
      }
    }

    // Fallback estándar único solo si relayMessage falló
    const displayEpisodes = animeEpisodesList.slice(0, 10);
    const episodeButtons = displayEpisodes.map(ep => ({
      buttonId: `ep_${animeSlug}_${ep.num}`,
      buttonText: { displayText: `📺 Ep ${ep.num}` },
      type: 1
    }));

    const actionButtons = [
      { buttonId: `info_${animeSlug}`, buttonText: { displayText: "ℹ️ Más Info" }, type: 1 },
      { buttonId: `list_${animeSlug}`, buttonText: { displayText: "📋 Lista Completa" }, type: 1 }
    ];

    if (anime.image) {
      try {
        const thumbRes = await axios.get(anime.image, { responseType: "arraybuffer", timeout: 10000 });
        await conn.sendMessage(m.chat, {
          image: Buffer.from(thumbRes.data),
          caption: infoNavidena,
          footer: `❄️ Capítulos 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Especial Navideño 🎄`,
          buttons: [...episodeButtons, ...actionButtons],
          headerType: 4
        }, { quoted: m });
      } catch {
        await conn.sendMessage(m.chat, {
          text: infoNavidena,
          footer: `❄️ Capítulos 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Especial Navideño 🎄`,
          buttons: [...episodeButtons, ...actionButtons]
        }, { quoted: m });
      }
    } else {
      await conn.sendMessage(m.chat, {
        text: infoNavidena,
        footer: `❄️ Capítulos 1-${Math.min(10, anime.episodios)} de ${anime.episodios} | Especial Navideño 🎄`,
        buttons: [...episodeButtons, ...actionButtons]
      }, { quoted: m });
    }

    await conn.sendMessage(m.chat, { react: { text: "🎁", key: m.key } }).catch(() => null);

  } catch (e) {
    console.error("[anime-search] Error:", e);
    await conn.sendMessage(m.chat, { react: { text: "💥", key: m.key } }).catch(() => null);
    m.reply("💥 ❄️ Error al buscar el anime en esta Navidad. Intenta nuevamente.");
  }
};

handler.before = async (m, { conn, usedPrefix }) => {
  const id = extractInteractiveId(m);
  if (!id || typeof id !== "string") return;

  const isAnimeAction = id.startsWith("ep_") || id.startsWith("info_") || id.startsWith("list_");
  if (!isAnimeAction) return;

  // Validación y Bloqueo de Duplicados (Message ID + Clave de Acción)
  const msgId = m.key?.id || m.id;
  global.animeProcessedMessages = global.animeProcessedMessages || new Map();
  const now = Date.now();
  for (const [k, v] of global.animeProcessedMessages.entries()) {
    if (now - v > 120000) global.animeProcessedMessages.delete(k);
  }

  if (msgId && global.animeProcessedMessages.has(msgId)) {
    return true;
  }

  const actionLockKey = `${m.chat}_${id}`;
  global.animeActionLocks = global.animeActionLocks || {};
  if (global.animeActionLocks[actionLockKey] && (now - global.animeActionLocks[actionLockKey] < 15000)) {
    return true;
  }
  global.animeActionLocks[actionLockKey] = now;
  if (msgId) global.animeProcessedMessages.set(msgId, now);

  try {
    // 1. Descarga de capítulo en documento: ep_${slug}_${epNum}
    if (id.startsWith("ep_")) {
      const lastUnderscore = id.lastIndexOf("_");
      if (lastUnderscore <= 3) return true;

      const slug = id.substring(3, lastUnderscore);
      const epNum = parseInt(id.substring(lastUnderscore + 1), 10);
      if (!slug || isNaN(epNum)) return true;

      cleanDownloadsDir();

      await conn.sendMessage(m.chat, { react: { text: "⏳", key: m.key } }).catch(() => null);

      global.animeSearches = global.animeSearches || {};
      let animeData = global.animeSearches[slug];

      if (!animeData) {
        try {
          animeData = await getAnimeInfo(slug);
          global.animeSearches[slug] = animeData;
        } catch {}
      }

      const animeTitle = animeData?.title || slug.replace(/-/g, " ");

      await conn.sendMessage(
        m.chat,
        {
          text: `🎬 Preparando Capítulo *${epNum}* de *${animeTitle}* en documento (Shadow Anime)... 🎁\n> Descargando tu regalo navideño al estilo ytmp4doc ❄️`
        },
        { quoted: m }
      );

      const { sources, downloads, directMp4 } = await getEpisodeSources(slug, epNum);

      let mediaSent = false;

      // 1. Envío directo como documento (Igual que ytmp4doc - { document: { url: directMp4 } })
      if (directMp4) {
        mediaSent = await sendAnimeDocument(conn, m, {
          directUrl: directMp4,
          animeTitle,
          epNum,
          image: animeData?.image
        });
      }

      // 2. Si no se pudo directo, intentar fuentes MEGA
      if (!mediaSent) {
        const megaLinks = downloads.filter(d => d.server === "Mega" && MEGA_RE.test(d.url));
        if (megaLinks.length > 0) {
          megaLinks.sort((a, b) => (a.language === "SUB" ? 0 : 1) - (b.language === "SUB" ? 0 : 1));
          for (const link of megaLinks) {
            try {
              const megaResult = await downloadMegaHybrid(link.url);
              if (megaResult?.buffer || megaResult?.file) {
                mediaSent = await sendAnimeDocument(conn, m, {
                  buffer: megaResult.buffer,
                  file: megaResult.file,
                  animeTitle,
                  epNum,
                  image: animeData?.image
                });
                if (mediaSent) break;
              }
            } catch (megaErr) {
              console.warn("[anime-ep] Error con link MEGA:", megaErr?.message);
            }
          }
        }
      }

      if (mediaSent) {
        await conn.sendMessage(m.chat, { react: { text: "🎁", key: m.key } }).catch(() => null);
        return true;
      }

      // 3. Fallback: Enlaces de descarga si no se pudo enviar como documento
      if (downloads.length > 0 || directMp4) {
        let msg = `╭───┈ 🎄 *SHADOW ANIME • NAVIDEÑO* 🎅\n`;
        msg += `│ ❄️ *Anime:* ${animeTitle}\n`;
        msg += `│ 📺 *Capítulo:* ${epNum}\n`;
        msg += `╰─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─\n\n`;

        if (directMp4) {
          msg += `⚡ *Descarga Directa Ultra Rápida:* \n${directMp4}\n\n`;
        }

        msg += `🎁 *Enlaces de descarga navideños disponibles:* ❄️\n\n`;
        downloads.forEach(d => {
          msg += `🔹 *${d.server}* (${d.language || "N/A"}): ${d.url}\n`;
        });

        await conn.sendMessage(m.chat, { text: msg }, { quoted: m });
        await conn.sendMessage(m.chat, { react: { text: "🎁", key: m.key } }).catch(() => null);
        return true;
      }

      m.reply("❄️ No se encontraron fuentes ni enlaces de descarga para este capítulo en esta Navidad.");
      return true;
    }

    // 2. Información detallada: info_${slug}
    if (id.startsWith("info_")) {
      const slug = id.replace("info_", "");

      global.animeSearches = global.animeSearches || {};
      let animeData = global.animeSearches[slug];

      if (!animeData) {
        try {
          animeData = await getAnimeInfo(slug);
          global.animeSearches[slug] = animeData;
        } catch {}
      }

      if (!animeData) {
        m.reply("❌ No se pudo cargar la información del anime.");
        return true;
      }

      const detailedInfo = [
        `╭───┈ 🎄 *INFORMACIÓN NAVIDEÑA DEL ANIME* 🎅`,
        `│ ❄️ *Título:* ${animeData.title}`,
        `│ 🎁 *Tipo:* ${animeData.type}`,
        `│ ⛄ *Capítulos:* ${animeData.episodios || animeData.episodes?.length || 0}`,
        `│ 🦌 *Estado:* ${animeData.statusStr || "Emisión/Finalizado"}`,
        `│ 🔔 *Temporada:* ${animeData.season || "Especial Navideño"}`,
        `│ 🌟 *Géneros:* ${Array.isArray(animeData.genres) ? animeData.genres.join(", ") : "Anime"}`,
        `╰─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─━─`,
        ``,
        `📝 *Sinopsis Navideña:*`,
        `${animeData.description || "Sin descripción disponible."}`,
        ``,
        `🌐 *Enlace:* ${animeData.url || `${BASE}/media/${slug}`}`
      ].join("\n");

      await conn.sendMessage(m.chat, { text: detailedInfo }, { quoted: m });
      return true;
    }

    // 3. Lista completa de capítulos: list_${slug}
    if (id.startsWith("list_")) {
      const slug = id.replace("list_", "");

      global.animeSearches = global.animeSearches || {};
      let animeData = global.animeSearches[slug];

      if (!animeData) {
        try {
          animeData = await getAnimeInfo(slug);
          global.animeSearches[slug] = animeData;
        } catch {}
      }

      const episodes = animeData?.episodesList || animeData?.episodes || [];
      const totalEp = episodes.length || animeData?.episodios || 0;

      let episodeList = `🎄 *LISTA DE CAPÍTULOS NAVIDEÑA* 🎅\n`;
      episodeList += `🎬 *${animeData?.title || slug}* (${totalEp} capítulos)\n\n`;

      const nums = episodes.map(e => e.num || e.number || e);
      for (let i = 0; i < nums.length; i += 10) {
        const chunk = nums.slice(i, i + 10);
        episodeList += `🎁 *Capítulos ${chunk[0]} - ${chunk[chunk.length - 1]}:* ${chunk.map(n => `[Ep ${n}]`).join(" ")}\n`;
      }

      episodeList += `\n💡 _Selecciona cualquier capítulo en el menú interactivo para descargarlo en documento._ ❄️`;

      await conn.sendMessage(m.chat, { text: episodeList }, { quoted: m });
      return true;
    }

  } catch (e) {
    cleanDownloadsDir();
    console.error("[anime-buttons] Error:", e);

    if (e.code === "ENOSPC" || e.message?.includes("ENOSPC")) {
      m.reply("❄️ *[AVISO NAVIDEÑO]* El servidor no tiene suficiente espacio libre en disco para procesar este archivo temporalmente.\n> Se ha liberado la memoria caché. Por favor intenta descargar de nuevo o usa los enlaces directos.");
    } else {
      m.reply("💥 ❄️ Error al procesar tu selección en esta Navidad: " + (e.message || e));
    }
    return true;
  }
};

handler.command = ["anime", "animedl"];
handler.tags = ["descargas"];
handler.help = ["anime <nombre> "];

export default handler;
