import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import chalk from 'chalk'
import { MichiJadiBot, isActiveConnection } from '../plugins/subbots/subs-conexion.js'
import { clearSQLiteSession, listRegisteredSessions } from './sqlite-db.js'
import {
  getControlStores,
  normalizePhone,
  isValidPhone,
  normalizeGroupJid,
  getSubBotConfig,
  updateSubBotConfig,
  isSubBotEnabledInGroup,
  setSubBotGroupEnabled,
  removeManualGroup,
  getSubBotSessionDir,
  getMergedSubBotProfile,
  saveSubBotProfile,
  restoreSubBotProfileToDisk,
  isOwnerPhone
} from './subbot-control.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const SESSION_COOKIE = 'shadow_session'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const OTP_TTL_MS = 5 * 60 * 1000
const OTP_COOLDOWN_MS = 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const PAIRING_JOB_TTL_MS = 120 * 1000
const GROUP_LIST_CACHE_MS = 30 * 1000
const MAX_BODY_BYTES = 1024 * 1024 // 1 MB

const otpStore = new Map() // key: phone -> { hash, expiresAt, createdAt, attempts, purpose }
const rateStore = new Map() // key: bucket -> { count, resetAt }
const pairingJobs = new Map() // key: phone -> job
const groupsCache = new Map() // key: phone -> { ts, groups }

let activeServer = null

const CATEGORY_META = {
  descargas: { label: 'Descargas', order: 1 },
  ia: { label: 'Inteligencia Artificial', order: 2 },
  stickers: { label: 'Stickers', order: 3 },
  grupos: { label: 'Grupos', order: 4 },
  herramientas: { label: 'Herramientas', order: 5 },
  economia: { label: 'Economía', order: 6 },
  gacha: { label: 'Gacha', order: 7 },
  fun: { label: 'Diversión', order: 8 },
  games: { label: 'Juegos', order: 9 },
  anime: { label: 'Anime', order: 10 },
  info: { label: 'Información', order: 11 },
  menus: { label: 'Menús', order: 12 },
  registro: { label: 'Registro', order: 13 },
  subbots: { label: 'Sub-Bots', order: 14 },
  nsfw: { label: 'NSFW (+18)', order: 15 },
  owner: { label: 'Owner', order: 16 }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

function loadDotEnv(envPath = path.resolve(process.cwd(), '.env')) {
  try {
    if (!fs.existsSync(envPath)) return
    const raw = fs.readFileSync(envPath, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      let val = trimmed.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (!(key in process.env)) process.env[key] = val
    }
  } catch {}
}

function getEnvConfig() {
  return {
    enabled: String(process.env.WEB_API_ENABLED ?? 'true').toLowerCase() !== 'false',
    host: process.env.WEB_API_HOST || '0.0.0.0',
    port: Number(process.env.WEB_API_PORT || 3001),
    apiKey: process.env.WEB_API_KEY || '',
    requireKey: String(process.env.WEB_API_REQUIRE_KEY ?? 'false').toLowerCase() === 'true',
    ownerSetupCode: process.env.OWNER_SETUP_CODE || process.env.WEB_API_KEY || '',
    requireOtp: String(process.env.REQUIRE_OTP ?? 'false').toLowerCase() === 'true',
    corsOrigin: process.env.WEB_CORS_ORIGIN || '*',
    panelDir: process.env.WEB_PANEL_DIR || '',
    maxSubBots: Number(process.env.MAX_SUBBOTS || global.maxSubBots || 20)
  }
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for']
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

function checkRateLimit(bucket, limit, windowMs) {
  const now = Date.now()
  if (rateStore.size > 5000) {
    for (const [k, v] of rateStore) if (v.resetAt <= now) rateStore.delete(k)
  }
  const entry = rateStore.get(bucket)
  if (!entry || entry.resetAt <= now) {
    rateStore.set(bucket, { count: 1, resetAt: now + windowMs })
    return { ok: true, remaining: limit - 1, retryAfterSec: 0 }
  }
  entry.count += 1
  if (entry.count > limit) {
    return { ok: false, remaining: 0, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) }
  }
  return { ok: true, remaining: limit - entry.count, retryAfterSec: 0 }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return `${salt}:${derived}`
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false
  const [salt, expectedHex] = stored.split(':')
  if (!salt || !expectedHex) return false
  const actual = crypto.scryptSync(String(password), salt, 64)
  const expected = Buffer.from(expectedHex, 'hex')
  if (actual.length !== expected.length) return false
  return crypto.timingSafeEqual(actual, expected)
}

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex')
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  if (ba.length !== bb.length || ba.length === 0) return false
  return crypto.timingSafeEqual(ba, bb)
}

function parseCookies(req) {
  const header = req.headers.cookie
  const out = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    try { out[k] = decodeURIComponent(v) } catch { out[k] = v }
  }
  return out
}

function isSecureReq(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted)
}

function setSessionCookie(req, res, token, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ]
  if (isSecureReq(req)) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

function clearSessionCookie(req, res) {
  setSessionCookie(req, res, '', 0)
}

function extractToken(req) {
  const auth = req.headers.authorization
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim()
    if (t) return t
  }
  const cookies = parseCookies(req)
  return cookies[SESSION_COOKIE] || ''
}

function createSession(phone) {
  const token = crypto.randomBytes(32).toString('base64url')
  const tokenHash = sha256(token)
  const now = Date.now()
  getControlStores().sessions.put(tokenHash, {
    phone,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS
  })
  return token
}

function deleteSession(token) {
  if (!token) return
  try { getControlStores().sessions.del(sha256(token)) } catch {}
}

function getAuthenticatedUser(req) {
  const token = extractToken(req)
  if (!token) return null
  const stores = getControlStores()
  const sess = stores.sessions.get(sha256(token))
  if (!sess || !sess.phone) return null
  if (sess.expiresAt && sess.expiresAt < Date.now()) {
    stores.sessions.del(sha256(token))
    return null
  }
  const user = stores.users.get(sess.phone)
  if (!user) return null
  return { token, user }
}

function publicUser(user) {
  if (!user) return null
  return {
    phone: user.phone,
    name: user.name || `Usuario ${user.phone.slice(-4)}`,
    verified: Boolean(user.verified),
    isOwner: isOwnerPhone(user.phone) && (Boolean(user.ownerAuthorized) || Boolean(user.verified)),
    isOwnerNumber: isOwnerPhone(user.phone),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || user.createdAt
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Cuerpo de solicitud demasiado grande'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try { resolve(JSON.parse(raw)) }
      catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })) }
    })
    req.on('error', (err) => reject(err))
  })
}

function sendJson(res, status, data) {
  if (res.writableEnded) return
  const payload = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  })
  res.end(payload)
}

function applyCors(req, res, cfg) {
  const origin = req.headers.origin
  if (!origin) return
  if (cfg.corsOrigin === '*') {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  } else {
    const allowed = cfg.corsOrigin.split(',').map((s) => s.trim()).filter(Boolean)
    if (allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
  }
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key')
}

function isSameOrigin(req) {
  const origin = req.headers.origin
  const host = req.headers.host
  if (!origin) return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

function checkApiKey(req, cfg, servingPanel) {
  if (!cfg.apiKey) return true
  if (req.url === '/api/health') return true
  if (servingPanel && !cfg.requireKey && isSameOrigin(req)) return true
  const provided = req.headers['x-api-key']
  return safeEqual(provided, cfg.apiKey)
}

function isMainBotOnline() {
  const sock = global.conn
  return Boolean(sock?.user?.id && isActiveConnection(sock))
}

function isJadibotEnabled() {
  if (global.MichiJadibts === false) return false
  try {
    const val = getControlStores().subbots.get('setting_jadibotmd')
    if (val === false) return false
  } catch {}
  return true
}

function getAllActiveSubBotSockets() {
  if (!Array.isArray(global.conns)) return []
  const byNum = new Map()
  for (const sock of global.conns) {
    if (!isActiveConnection(sock)) continue
    const num = normalizePhone(sock.user?.id || sock.user?.jid || (sock._sessionPath ? path.basename(sock._sessionPath) : ''))
    if (num) byNum.set(num, sock)
  }
  return [...byNum.entries()].map(([number, sock]) => ({ number, sock }))
}

function findSubBotSocket(number) {
  const clean = normalizePhone(number)
  if (!clean || !Array.isArray(global.conns)) return null
  for (let i = global.conns.length - 1; i >= 0; i--) {
    const sock = global.conns[i]
    if (!sock) continue
    const sockNum = normalizePhone(sock.user?.id || sock.user?.jid || (sock._sessionPath ? path.basename(sock._sessionPath) : ''))
    if (sockNum === clean) return sock
  }
  return null
}

function hasSavedSession(number) {
  const clean = normalizePhone(number)
  if (!clean) return false
  const dir = getSubBotSessionDir(clean)
  if (fs.existsSync(path.join(dir, 'creds.json'))) return true
  try {
    const registered = listRegisteredSessions(global.jadi || 'Sessions/SubBot')
    return registered.some((s) => path.basename(s) === clean)
  } catch {
    return false
  }
}

function getRegisteredSessionNumbers() {
  const set = new Set()
  try {
    for (const s of listRegisteredSessions(global.jadi || 'Sessions/SubBot')) {
      const n = normalizePhone(path.basename(s))
      if (n) set.add(n)
    }
  } catch {}
  try {
    const base = path.resolve(process.cwd(), global.jadi || 'Sessions/SubBot')
    if (fs.existsSync(base)) {
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (e.isDirectory() && fs.existsSync(path.join(base, e.name, 'creds.json'))) {
          const n = normalizePhone(e.name)
          if (n) set.add(n)
        }
      }
    }
  } catch {}
  return set
}

function getOrInitBotSettings(number) {
  if (!global.db?.data) return { self: false, gponly: false, antiPrivate: false, antiSpam: false, autoread: false, restrict: true }
  if (!global.db.data.settings) global.db.data.settings = {}
  const jid = `${normalizePhone(number)}@s.whatsapp.net`
  const cur = global.db.data.settings[jid] || (global.db.data.settings[jid] = {
    self: false,
    restrict: true,
    jadibotmd: true,
    antiPrivate: false,
    gponly: false,
    antiSpam: false,
    autoread: false
  })
  return cur
}

function sanitizeBotSettings(cur) {
  return {
    self: Boolean(cur?.self),
    gponly: Boolean(cur?.gponly),
    antiPrivate: Boolean(cur?.antiPrivate),
    antiSpam: Boolean(cur?.antiSpam),
    autoread: Boolean(cur?.autoread),
    restrict: cur?.restrict !== false
  }
}

function sanitizePairingJob(job) {
  if (!job) return null
  return {
    active: job.status === 'initializing' || job.status === 'ready',
    status: job.status,
    method: job.method,
    phone: job.phone,
    code: job.code || null,
    formattedCode: job.formattedCode || null,
    qrDataUrl: job.qrDataUrl || null,
    expiresAt: job.expiresAt || null,
    error: job.error || null,
    updatedAt: job.updatedAt
  }
}

function cleanupPairingJob(number) {
  const job = pairingJobs.get(number)
  if (!job) return
  if (job.timer) clearTimeout(job.timer)
  try { job.handle?.cancel?.() } catch {}
  pairingJobs.delete(number)
}

function getSubBotStatusSummary(number) {
  const clean = normalizePhone(number)
  const sock = findSubBotSocket(clean)
  const online = Boolean(sock && isActiveConnection(sock))
  const job = pairingJobs.get(clean)
  const cfg = getSubBotConfig(clean)
  const profile = getMergedSubBotProfile(clean)
  const settings = sanitizeBotSettings(getOrInitBotSettings(clean))
  const saved = hasSavedSession(clean)

  let status = 'offline'
  if (online) status = 'connected'
  else if (job && (job.status === 'initializing' || job.status === 'ready')) status = 'pairing'
  else if (sock?._reconnectPending) status = 'reconnecting'

  const cachedGroups = groupsCache.get(clean)?.groups || []
  const activeGroupsCount = cachedGroups.filter((g) => isSubBotEnabledInGroup(clean, g.jid)).length
  const connectedAt = sock?.uptime || (online ? Date.now() : null)

  return {
    number: clean,
    jid: online ? (sock.user?.jid || `${clean}@s.whatsapp.net`) : `${clean}@s.whatsapp.net`,
    status,
    name: profile.name || sock?.user?.name || sock?.user?.verifiedName || `Shadow Sub ${clean.slice(-4)}`,
    pushName: sock?.user?.name || sock?.user?.verifiedName || null,
    connectedAt,
    uptimeSec: connectedAt ? Math.max(0, Math.floor((Date.now() - connectedAt) / 1000)) : 0,
    hasSavedSession: saved,
    groupMode: cfg.groupMode,
    groupsCount: cachedGroups.length,
    activeGroupsCount,
    disabledGroupsCount: cfg.disabledGroups.length,
    enabledGroupsCount: cfg.enabledGroups.length,
    disabledPluginsCount: cfg.disabledPlugins.length,
    disabledCategoriesCount: cfg.disabledCategories.length,
    disabledCommandsCount: cfg.disabledCommands.length,
    silentDisabledCommand: cfg.silentDisabledCommand,
    profile,
    settings,
    pairing: sanitizePairingJob(job)
  }
}

function extractPluginCommands(plugin, relPath) {
  const out = []
  const push = (val) => {
    const clean = String(val || '').trim().toLowerCase()
    if (clean && !out.includes(clean)) out.push(clean)
  }
  const cmd = plugin?.command
  if (typeof cmd === 'string') {
    push(cmd)
  } else if (Array.isArray(cmd)) {
    for (const c of cmd) {
      if (typeof c === 'string') push(c)
      else if (c instanceof RegExp) {
        const body = c.source.replace(/^\^|\$$/g, '').replace(/^\(|\)$/g, '')
        for (const part of body.split('|')) {
          if (/^[a-zA-Z0-9áéíóúüñ_-]{1,28}$/.test(part)) push(part)
        }
      }
    }
  } else if (cmd instanceof RegExp) {
    const body = cmd.source.replace(/^\^|\$$/g, '').replace(/^\(|\)$/g, '')
    for (const part of body.split('|')) {
      const cleaned = part.replace(/\\[-_.]/g, (m) => m[1]).replace(/\?.*$/, '')
      if (/^[a-zA-Z0-9áéíóúüñ_-]{2,28}$/.test(cleaned)) push(cleaned)
    }
  }
  if (!out.length && Array.isArray(plugin?.help)) {
    for (const h of plugin.help) {
      const first = String(h || '').trim().split(/\s+/)[0]
      if (first) push(first)
    }
  }
  if (!out.length) {
    const file = relPath.split('/').pop().replace(/\.js$/, '')
    push(file)
  }
  return out
}

function buildCommandsCatalog(includeOwner = false) {
  const plugins = global.plugins || {}
  const list = []
  const catCounts = new Map()

  for (const [relPath, plugin] of Object.entries(plugins)) {
    if (!plugin) continue
    const baseName = relPath.split('/').pop()
    if (baseName.startsWith('_')) continue
    const folder = relPath.includes('/') ? relPath.split('/')[0].toLowerCase() : 'otros'
    const isOwnerOnly = Boolean(plugin.rowner || plugin.owner || plugin.mods || folder === 'owner')
    if (isOwnerOnly && !includeOwner) continue

    const commands = extractPluginCommands(plugin, relPath)
    if (!commands.length) continue
    const help = Array.isArray(plugin.help) ? plugin.help.map((h) => String(h)).slice(0, 6) : []

    list.push({
      id: relPath,
      category: folder,
      primary: commands[0],
      commands: commands.slice(0, 12),
      help,
      globallyDisabled: Boolean(plugin.disabled),
      flags: {
        rowner: Boolean(plugin.rowner),
        owner: Boolean(plugin.owner),
        mods: Boolean(plugin.mods),
        admin: Boolean(plugin.admin),
        botAdmin: Boolean(plugin.botAdmin),
        group: Boolean(plugin.group),
        private: Boolean(plugin.private),
        premium: Boolean(plugin.premium),
        nsfw: folder === 'nsfw' || (Array.isArray(plugin.tags) && plugin.tags.includes('nsfw')),
        ownerOnly: isOwnerOnly
      }
    })
    catCounts.set(folder, (catCounts.get(folder) || 0) + 1)
  }

  const categories = [...catCounts.entries()]
    .map(([id, count]) => ({
      id,
      label: CATEGORY_META[id]?.label || (id.charAt(0).toUpperCase() + id.slice(1)),
      order: CATEGORY_META[id]?.order || 99,
      count
    }))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))

  list.sort((a, b) => a.primary.localeCompare(b.primary))
  return { categories, plugins: list }
}

function isParticipantAdmin(p) {
  if (!p) return false
  return p.admin === 'admin' || p.admin === 'superadmin' || p.admin === 'creator' || p.isAdmin === true || p.isSuperAdmin === true
}

function participantMatchesPhone(p, phone) {
  if (!p || !phone) return false
  const cands = [p.id, p.jid, p.phoneNumber, p.pn, p.phone].filter(Boolean)
  for (const c of cands) {
    const n = normalizePhone(c)
    if (n && (n === phone || (n.length >= 10 && phone.length >= 10 && n.slice(-10) === phone.slice(-10)))) return true
  }
  return false
}

function getChatOptions(jid) {
  const c = global.db?.data?.chats?.[jid] || {}
  return {
    welcome: c.welcome !== false,
    antiLink: Boolean(c.antiLink || c.antilink),
    detect: c.detect !== false,
    modoadmin: Boolean(c.modoadmin || c.soloadmin),
    nsfw: Boolean(c.nsfw),
    autoresponder: Boolean(c.autoresponder),
    economy: c.economy !== false,
    gacha: c.gacha !== false,
    reaction: Boolean(c.reaction),
    antifake: Boolean(c.antifake),
    autoAceptar: Boolean(c.autoAceptar),
    autoRechazar: Boolean(c.autoRechazar)
  }
}

async function fetchGroupsForSubBot(number, viewerPhone, { refresh = false, isOwner = false } = {}) {
  const clean = normalizePhone(number)
  const sock = findSubBotSocket(clean)
  const online = Boolean(sock && isActiveConnection(sock))
  const cfg = getSubBotConfig(clean)

  let rawGroups = []
  const cached = groupsCache.get(clean)
  if (online && !refresh && cached && Date.now() - cached.ts < GROUP_LIST_CACHE_MS) {
    rawGroups = cached.groups
  } else if (online) {
    const byJid = new Map()
    try {
      const participating = await sock.groupFetchAllParticipating()
      if (participating && typeof participating === 'object') {
        for (const [jid, meta] of Object.entries(participating)) {
          if (!jid.endsWith('@g.us')) continue
          const participants = Array.isArray(meta?.participants) ? meta.participants : []
          byJid.set(jid, {
            jid,
            subject: meta?.subject || jid.split('@')[0],
            desc: typeof meta?.desc === 'string' ? meta.desc.slice(0, 140) : '',
            participantsCount: participants.length || Number(meta?.size) || 0,
            isBotAdmin: participants.some((p) => participantMatchesPhone(p, clean) && isParticipantAdmin(p)),
            isUserAdmin: participants.some((p) => participantMatchesPhone(p, viewerPhone) && isParticipantAdmin(p))
          })
        }
      }
    } catch {}
    if (byJid.size === 0 && sock.chats) {
      for (const [jid, chat] of Object.entries(sock.chats)) {
        if (!jid.endsWith('@g.us')) continue
        const meta = chat?.metadata || {}
        const participants = Array.isArray(meta.participants) ? meta.participants : []
        byJid.set(jid, {
          jid,
          subject: meta.subject || chat?.subject || chat?.name || jid.split('@')[0],
          desc: '',
          participantsCount: participants.length || 0,
          isBotAdmin: participants.some((p) => participantMatchesPhone(p, clean) && isParticipantAdmin(p)),
          isUserAdmin: participants.some((p) => participantMatchesPhone(p, viewerPhone) && isParticipantAdmin(p))
        })
      }
    }
    rawGroups = [...byJid.values()]
    groupsCache.set(clean, { ts: Date.now(), groups: rawGroups })
  } else if (cached) {
    rawGroups = cached.groups
  }

  const knownJids = new Set(rawGroups.map((g) => g.jid))
  const combined = rawGroups.map((g) => {
    const dbChat = global.db?.data?.chats?.[g.jid] || {}
    const primaryNum = dbChat.primaryBot ? normalizePhone(dbChat.primaryBot) : null
    return {
      ...g,
      manual: false,
      enabled: isSubBotEnabledInGroup(clean, g.jid),
      primaryBot: primaryNum,
      isPrimary: primaryNum === clean,
      isBanned: Boolean(dbChat.isBanned),
      canEditOptions: Boolean(isOwner || g.isUserAdmin),
      options: getChatOptions(g.jid)
    }
  })

  const manualJids = new Set([...cfg.disabledGroups, ...cfg.enabledGroups])
  for (const jid of manualJids) {
    if (knownJids.has(jid)) continue
    const dbChat = global.db?.data?.chats?.[jid] || {}
    const primaryNum = dbChat.primaryBot ? normalizePhone(dbChat.primaryBot) : null
    combined.push({
      jid,
      subject: dbChat.subject || `Grupo ${jid.split('@')[0].slice(-6)}`,
      desc: 'Agregado manualmente o sin sincronizar',
      participantsCount: 0,
      isBotAdmin: false,
      isUserAdmin: false,
      manual: true,
      enabled: isSubBotEnabledInGroup(clean, jid),
      primaryBot: primaryNum,
      isPrimary: primaryNum === clean,
      isBanned: Boolean(dbChat.isBanned),
      canEditOptions: Boolean(isOwner),
      options: getChatOptions(jid)
    })
  }

  combined.sort((a, b) => Number(a.manual) - Number(b.manual) || a.subject.localeCompare(b.subject))
  return {
    groupMode: cfg.groupMode,
    subbotNumber: clean,
    subbotOnline: online,
    groups: combined
  }
}

async function sendOtpToWhatsApp(phone, code, purpose) {
  if (!isMainBotOnline()) {
    throw Object.assign(new Error('El bot principal está desconectado. No se puede enviar el código por WhatsApp en este momento.'), { status: 503 })
  }
  const jid = `${phone}@s.whatsapp.net`
  const purposeLabel = {
    register: 'completar tu registro',
    login: 'iniciar sesión',
    verify: 'verificar tu cuenta',
    recover: 'recuperar tu contraseña'
  }[purpose] || 'continuar'
  const text = [
    '🔐 *SHADOW-BOT-MD • Código de Verificación*',
    '',
    `Tu código para ${purposeLabel} en el panel web es:`,
    '',
    `\`\`\`${code}\`\`\``,
    '',
    '⏱️ Expira en *5 minutos*. No compartas este código con nadie.'
  ].join('\n')
  await global.conn.sendMessage(jid, { text })
}

function consumeOtp(phone, code, expectedPurpose) {
  const entry = otpStore.get(phone)
  if (!entry) return { ok: false, error: 'No hay ningún código activo para este número. Solicita uno nuevo.' }
  if (entry.expiresAt < Date.now()) {
    otpStore.delete(phone)
    return { ok: false, error: 'El código ha expirado. Solicita uno nuevo.' }
  }
  if (expectedPurpose && entry.purpose !== expectedPurpose) {
    return { ok: false, error: 'Este código no corresponde a esta acción.' }
  }
  entry.attempts += 1
  if (entry.attempts > OTP_MAX_ATTEMPTS) {
    otpStore.delete(phone)
    return { ok: false, error: 'Demasiados intentos fallidos. Solicita un nuevo código.' }
  }
  const cleanCode = String(code || '').replace(/\D/g, '')
  if (!safeEqual(sha256(cleanCode), entry.hash)) {
    return { ok: false, error: 'Código incorrecto.' }
  }
  otpStore.delete(phone)
  return { ok: true }
}

function resolveTargetNumber(urlObj, authUser) {
  const requested = urlObj.searchParams.get('target')
  if (!requested) return authUser.phone
  const clean = normalizePhone(requested)
  if (!isValidPhone(clean)) {
    throw Object.assign(new Error('Número de Sub-Bot objetivo inválido'), { status: 400 })
  }
  const isOwner = publicUser(authUser).isOwner
  if (clean !== authUser.phone && !isOwner) {
    throw Object.assign(new Error('Solo los Owners pueden gestionar otros Sub-Bots'), { status: 403 })
  }
  return clean
}

function serveStaticFile(req, res, panelDir, pathname) {
  const root = path.resolve(panelDir)
  let rel = pathname === '/' ? '/index.html' : pathname
  try { rel = decodeURIComponent(rel) } catch {}
  const candidate = path.resolve(root, '.' + rel)
  if (!candidate.startsWith(root)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  let filePath = candidate
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (path.extname(rel)) {
      res.writeHead(404)
      res.end('Not Found')
      return
    }
    filePath = path.join(root, 'index.html')
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404)
    res.end('Panel build not found')
    return
  }
  const ext = path.extname(filePath).toLowerCase()
  const content = fs.readFileSync(filePath)
  const isAsset = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': content.length,
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
  })
  res.end(content)
}

async function handleApi(req, res, urlObj, cfg) {
  const method = req.method.toUpperCase()
  const pathname = urlObj.pathname.replace(/\/+$/, '') || '/'
  const ip = getClientIp(req)
  const stores = getControlStores()

  // ---- PUBLIC ENDPOINTS ----
  if (method === 'GET' && pathname === '/api/health') {
    const activeSubs = getAllActiveSubBotSockets()
    const mainOnline = isMainBotOnline()
    return sendJson(res, 200, {
      ok: true,
      mode: 'live',
      botName: global.botname || 'SHADOW-BOT-MD',
      version: String(global.vs || '1.3.2').replace('^', ''),
      uptimeSec: Math.floor(process.uptime()),
      mainBotOnline: mainOnline,
      mainBotNumber: mainOnline ? normalizePhone(global.conn?.user?.id || '') : null,
      activeSubBots: activeSubs.length,
      maxSubBots: cfg.maxSubBots,
      jadibotEnabled: isJadibotEnabled(),
      otpAvailable: mainOnline,
      requireOtp: cfg.requireOtp,
      totalPlugins: Object.keys(global.plugins || {}).filter((k) => !k.split('/').pop().startsWith('_')).length
    })
  }

  if (method === 'GET' && pathname === '/api/public/stats') {
    const activeSubs = getAllActiveSubBotSockets()
    const mainOnline = isMainBotOnline()
    return sendJson(res, 200, {
      mode: 'live',
      botName: global.botname || 'SHADOW-BOT-MD',
      mainBotOnline: mainOnline,
      activeSubBots: activeSubs.length,
      maxSubBots: cfg.maxSubBots,
      jadibotEnabled: isJadibotEnabled(),
      otpAvailable: mainOnline,
      requireOtp: cfg.requireOtp,
      totalPlugins: Object.keys(global.plugins || {}).filter((k) => !k.split('/').pop().startsWith('_')).length,
      channelUrl: global.channel || null,
      groupUrl: global.group || null,
      communityUrl: global.community || null
    })
  }

  if (method === 'POST' && pathname === '/api/auth/check-phone') {
    const rl = checkRateLimit(`chk:${ip}`, 40, 60 * 1000)
    if (!rl.ok) return sendJson(res, 429, { error: `Espera ${rl.retryAfterSec}s antes de reintentar.` })
    const body = await readJsonBody(req)
    const phone = normalizePhone(body.phone)
    const valid = isValidPhone(phone)
    const existing = valid ? stores.users.get(phone) : null
    return sendJson(res, 200, {
      valid,
      normalized: phone,
      exists: Boolean(existing),
      isOwnerNumber: valid && isOwnerPhone(phone),
      requiresOwnerCode: valid && isOwnerPhone(phone) && !isMainBotOnline(),
      otpAvailable: isMainBotOnline()
    })
  }

  if (method === 'POST' && pathname === '/api/auth/otp/request') {
    const body = await readJsonBody(req)
    const phone = normalizePhone(body.phone)
    const purpose = ['register', 'login', 'verify', 'recover'].includes(body.purpose) ? body.purpose : 'verify'
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Ingresa un número de teléfono válido con código de país (ej. 584121234567).' })
    const rlIp = checkRateLimit(`otp-ip:${ip}`, 10, 10 * 60 * 1000)
    if (!rlIp.ok) return sendJson(res, 429, { error: `Demasiadas solicitudes. Intenta en ${rlIp.retryAfterSec}s.` })
    const prev = otpStore.get(phone)
    if (prev && Date.now() - prev.createdAt < OTP_COOLDOWN_MS) {
      const wait = Math.ceil((OTP_COOLDOWN_MS - (Date.now() - prev.createdAt)) / 1000)
      return sendJson(res, 429, { error: `Debes esperar ${wait}s para solicitar otro código.` })
    }
    const existing = stores.users.get(phone)
    if (purpose === 'recover' && !existing) {
      return sendJson(res, 404, { error: 'No existe ninguna cuenta registrada con ese número.' })
    }
    if (purpose === 'register' && existing?.verified) {
      return sendJson(res, 409, { error: 'Ese número ya está registrado y verificado. Inicia sesión.' })
    }
    const code = String(crypto.randomInt(100000, 1000000))
    await sendOtpToWhatsApp(phone, code, purpose)
    otpStore.set(phone, {
      hash: sha256(code),
      expiresAt: Date.now() + OTP_TTL_MS,
      createdAt: Date.now(),
      attempts: 0,
      purpose
    })
    return sendJson(res, 200, { ok: true, expiresInSec: Math.floor(OTP_TTL_MS / 1000) })
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    const rl = checkRateLimit(`reg:${ip}`, 15, 10 * 60 * 1000)
    if (!rl.ok) return sendJson(res, 429, { error: `Demasiados intentos. Espera ${rl.retryAfterSec}s.` })
    const body = await readJsonBody(req)
    const name = String(body.name || '').trim().slice(0, 40)
    const phone = normalizePhone(body.phone)
    const password = String(body.password || '')
    const otpCode = String(body.otpCode || '').trim()
    const ownerCode = String(body.ownerCode || '').trim()

    if (name.length < 2) return sendJson(res, 400, { error: 'Ingresa un nombre de al menos 2 caracteres.' })
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Número de teléfono inválido. Incluye el código de país sin el símbolo +.' })
    if (password.length < 6 || password.length > 128) return sendJson(res, 400, { error: 'La contraseña debe tener entre 6 y 128 caracteres.' })

    const existing = stores.users.get(phone)
    if (existing) {
      if (!existing.verified && otpCode) {
        const check = consumeOtp(phone, otpCode, 'register')
        if (!check.ok) return sendJson(res, 400, { error: check.error })
        const ownerNum = isOwnerPhone(phone)
        const claimed = {
          phone,
          name,
          passwordHash: hashPassword(password),
          verified: true,
          ownerAuthorized: ownerNum,
          createdAt: Date.now(),
          lastLoginAt: Date.now()
        }
        stores.users.put(phone, claimed)
        const token = createSession(phone)
        setSessionCookie(req, res, token)
        return sendJson(res, 200, { token, user: publicUser(claimed), subbotStatus: getSubBotStatusSummary(phone) })
      }
      return sendJson(res, 409, { error: 'Ese número ya está registrado. Inicia sesión o recupéralo con un código de WhatsApp.' })
    }

    let verified = false
    if (otpCode) {
      const check = consumeOtp(phone, otpCode, 'register')
      if (!check.ok) return sendJson(res, 400, { error: check.error })
      verified = true
    } else if (cfg.requireOtp) {
      return sendJson(res, 400, { error: 'Este servidor requiere verificación por código de WhatsApp para registrarse.' })
    }

    const ownerNum = isOwnerPhone(phone)
    let ownerAuthorized = false
    if (ownerNum) {
      if (verified) {
        ownerAuthorized = true
      } else if (cfg.ownerSetupCode && safeEqual(ownerCode, cfg.ownerSetupCode)) {
        ownerAuthorized = true
      } else {
        return sendJson(res, 403, {
          error: isMainBotOnline()
            ? 'Este número pertenece a un Owner. Verifica con código de WhatsApp o ingresa el código de autorización (OWNER_SETUP_CODE).'
            : 'Este número pertenece a un Owner. Ingresa el código de autorización OWNER_SETUP_CODE configurado en el servidor.'
        })
      }
    }

    const user = {
      phone,
      name,
      passwordHash: hashPassword(password),
      verified,
      ownerAuthorized,
      createdAt: Date.now(),
      lastLoginAt: Date.now()
    }
    stores.users.put(phone, user)
    const token = createSession(phone)
    setSessionCookie(req, res, token)
    return sendJson(res, 201, { token, user: publicUser(user), subbotStatus: getSubBotStatusSummary(phone) })
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const rl = checkRateLimit(`log:${ip}`, 25, 10 * 60 * 1000)
    if (!rl.ok) return sendJson(res, 429, { error: `Demasiados intentos. Espera ${rl.retryAfterSec}s.` })
    const body = await readJsonBody(req)
    const phone = normalizePhone(body.phone)
    const password = String(body.password || '')
    if (!isValidPhone(phone) || !password) {
      return sendJson(res, 400, { error: 'Ingresa tu número de teléfono y contraseña.' })
    }
    const user = stores.users.get(phone)
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return sendJson(res, 401, { error: 'Número de teléfono o contraseña incorrectos.' })
    }
    user.lastLoginAt = Date.now()
    stores.users.put(phone, user)
    const token = createSession(phone)
    setSessionCookie(req, res, token)
    return sendJson(res, 200, { token, user: publicUser(user), subbotStatus: getSubBotStatusSummary(phone) })
  }

  if (method === 'POST' && pathname === '/api/auth/otp/verify') {
    const rl = checkRateLimit(`otpv:${ip}`, 20, 10 * 60 * 1000)
    if (!rl.ok) return sendJson(res, 429, { error: `Demasiados intentos. Espera ${rl.retryAfterSec}s.` })
    const body = await readJsonBody(req)
    const purpose = ['login', 'verify', 'recover'].includes(body.purpose) ? body.purpose : 'verify'
    const code = String(body.code || '').trim()

    if (purpose === 'verify') {
      const auth = getAuthenticatedUser(req)
      if (!auth) return sendJson(res, 401, { error: 'Debes iniciar sesión.' })
      const check = consumeOtp(auth.user.phone, code, 'verify')
      if (!check.ok) return sendJson(res, 400, { error: check.error })
      auth.user.verified = true
      if (isOwnerPhone(auth.user.phone)) auth.user.ownerAuthorized = true
      stores.users.put(auth.user.phone, auth.user)
      return sendJson(res, 200, { ok: true, user: publicUser(auth.user) })
    }

    const phone = normalizePhone(body.phone)
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Número inválido.' })
    const check = consumeOtp(phone, code, purpose)
    if (!check.ok) return sendJson(res, 400, { error: check.error })

    let user = stores.users.get(phone)
    if (purpose === 'recover') {
      if (!user) return sendJson(res, 404, { error: 'Cuenta no encontrada.' })
      const newPassword = String(body.newPassword || '')
      if (newPassword.length < 6) return sendJson(res, 400, { error: 'La nueva contraseña debe tener al menos 6 caracteres.' })
      user.passwordHash = hashPassword(newPassword)
      user.verified = true
      if (isOwnerPhone(phone)) user.ownerAuthorized = true
      user.lastLoginAt = Date.now()
      stores.users.put(phone, user)
    } else {
      // login (creates account if it doesn't exist yet)
      if (!user) {
        const name = String(body.name || '').trim().slice(0, 40) || `Shadow ${phone.slice(-4)}`
        user = {
          phone,
          name,
          passwordHash: hashPassword(crypto.randomBytes(24).toString('base64url')),
          verified: true,
          ownerAuthorized: isOwnerPhone(phone),
          createdAt: Date.now(),
          lastLoginAt: Date.now()
        }
      } else {
        user.verified = true
        if (isOwnerPhone(phone)) user.ownerAuthorized = true
        user.lastLoginAt = Date.now()
      }
      stores.users.put(phone, user)
    }
    const token = createSession(phone)
    setSessionCookie(req, res, token)
    return sendJson(res, 200, { token, user: publicUser(user), subbotStatus: getSubBotStatusSummary(phone) })
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    deleteSession(extractToken(req))
    clearSessionCookie(req, res)
    return sendJson(res, 200, { ok: true })
  }

  // ---- AUTHENTICATED ENDPOINTS ----
  const auth = getAuthenticatedUser(req)
  if (!auth) return sendJson(res, 401, { error: 'Sesión expirada o no iniciada.' })
  const authUser = auth.user
  const pubUser = publicUser(authUser)

  if (method === 'GET' && pathname === '/api/auth/me') {
    return sendJson(res, 200, {
      user: pubUser,
      subbotStatus: getSubBotStatusSummary(authUser.phone),
      otpAvailable: isMainBotOnline()
    })
  }

  if (method === 'PATCH' && pathname === '/api/auth/me') {
    const body = await readJsonBody(req)
    if (body.name !== undefined) {
      const name = String(body.name || '').trim().slice(0, 40)
      if (name.length < 2) return sendJson(res, 400, { error: 'El nombre debe tener al menos 2 caracteres.' })
      authUser.name = name
    }
    if (body.newPassword !== undefined) {
      const cur = String(body.currentPassword || '')
      const next = String(body.newPassword || '')
      if (next.length < 6 || next.length > 128) return sendJson(res, 400, { error: 'La nueva contraseña debe tener al menos 6 caracteres.' })
      if (!verifyPassword(cur, authUser.passwordHash)) return sendJson(res, 400, { error: 'La contraseña actual no es correcta.' })
      authUser.passwordHash = hashPassword(next)
    }
    stores.users.put(authUser.phone, authUser)
    return sendJson(res, 200, { user: publicUser(authUser) })
  }

  // ---- SUBBOT LIFECYCLE ----
  if (method === 'GET' && pathname === '/api/subbot/status') {
    const target = resolveTargetNumber(urlObj, authUser)
    return sendJson(res, 200, getSubBotStatusSummary(target))
  }

  if (method === 'POST' && pathname === '/api/subbot/pair') {
    const body = await readJsonBody(req)
    const pairMethod = body.method === 'qr' ? 'qr' : 'code'
    const target = resolveTargetNumber(urlObj, authUser)
    const requestedPhone = body.phone ? normalizePhone(body.phone) : target

    if (requestedPhone !== target && !pubUser.isOwner) {
      return sendJson(res, 403, { error: 'Solo puedes vincular el número de teléfono con el que te registraste.' })
    }
    if (!isValidPhone(requestedPhone)) {
      return sendJson(res, 400, { error: 'Número de teléfono inválido.' })
    }
    if (!isJadibotEnabled() && !pubUser.isOwner) {
      return sendJson(res, 403, { error: 'La creación de nuevos Sub-Bots está desactivada temporalmente por los administradores.' })
    }

    const activeSubs = getAllActiveSubBotSockets()
    const alreadyOnline = activeSubs.some((s) => s.number === requestedPhone)
    if (!alreadyOnline && activeSubs.length >= cfg.maxSubBots && !pubUser.isOwner) {
      return sendJson(res, 409, { error: `No hay espacios disponibles (${activeSubs.length}/${cfg.maxSubBots} Sub-Bots activos).` })
    }

    const rl = checkRateLimit(`pair:${requestedPhone}`, 6, 5 * 60 * 1000)
    if (!rl.ok && !pubUser.isOwner) {
      return sendJson(res, 429, { error: `Demasiados intentos de vinculación. Espera ${rl.retryAfterSec}s.` })
    }

    cleanupPairingJob(requestedPhone)

    const now = Date.now()
    let resolveInitial
    const initialPromise = new Promise((r) => { resolveInitial = r })
    const initialTimeout = setTimeout(() => resolveInitial?.('timeout'), 15000)
    const doneInitial = (tag) => {
      clearTimeout(initialTimeout)
      resolveInitial?.(tag)
      resolveInitial = null
    }

    const job = {
      phone: requestedPhone,
      method: pairMethod,
      status: 'initializing',
      code: null,
      formattedCode: null,
      qrDataUrl: null,
      error: null,
      startedAt: now,
      updatedAt: now,
      expiresAt: now + PAIRING_JOB_TTL_MS,
      handle: null,
      timer: null
    }

    job.timer = setTimeout(() => {
      const current = pairingJobs.get(requestedPhone)
      if (current === job && current.status !== 'connected') {
        current.status = 'expired'
        current.error = 'El tiempo de vinculación expiró. Genera un código nuevo.'
        current.updatedAt = Date.now()
        try { current.handle?.cancel?.() } catch {}
        doneInitial('expired')
      }
    }, PAIRING_JOB_TTL_MS)

    pairingJobs.set(requestedPhone, job)

    const jadiDir = global.jadi || 'Sessions/SubBot'
    const pathMichiJadiBot = path.join(jadiDir, requestedPhone)
    if (!fs.existsSync(pathMichiJadiBot)) fs.mkdirSync(pathMichiJadiBot, { recursive: true })

    try {
      const handle = await MichiJadiBot({
        pathMichiJadiBot,
        m: null,
        conn: global.conn,
        args: pairMethod === 'code' ? ['code'] : [],
        usedPrefix: '.',
        command: pairMethod === 'code' ? 'code' : 'qr',
        pairingPhoneNumber: requestedPhone,
        fromCommand: true,
        fromWeb: true,
        callbacks: {
          onPairingCode: ({ code, formatted, phone, expiresInMs }) => {
            if (pairingJobs.get(requestedPhone) !== job) return
            job.status = 'ready'
            job.code = code
            job.formattedCode = formatted
            job.phone = phone || requestedPhone
            job.error = null
            job.updatedAt = Date.now()
            job.expiresAt = Date.now() + (expiresInMs || 60000)
            doneInitial('ready')
          },
          onQr: ({ dataUrl, expiresInMs }) => {
            if (pairingJobs.get(requestedPhone) !== job) return
            job.status = 'ready'
            job.qrDataUrl = dataUrl
            job.error = null
            job.updatedAt = Date.now()
            job.expiresAt = Date.now() + (expiresInMs || 45000)
            doneInitial('ready')
          },
          onOpen: ({ number }) => {
            restoreSubBotProfileToDisk(number || requestedPhone)
            groupsCache.delete(requestedPhone)
            if (pairingJobs.get(requestedPhone) === job) {
              if (job.timer) clearTimeout(job.timer)
              job.status = 'connected'
              job.code = null
              job.formattedCode = null
              job.qrDataUrl = null
              job.error = null
              job.updatedAt = Date.now()
              doneInitial('connected')
              setTimeout(() => {
                if (pairingJobs.get(requestedPhone) === job) pairingJobs.delete(requestedPhone)
              }, 30000)
            }
          },
          onClose: ({ reason, expired, loggedOut }) => {
            if (pairingJobs.get(requestedPhone) !== job || job.status === 'connected') return
            if (loggedOut || expired) {
              if (job.timer) clearTimeout(job.timer)
              job.status = expired ? 'expired' : 'error'
              job.error = expired
                ? 'El tiempo de vinculación expiró. Intenta nuevamente.'
                : `WhatsApp cerró la sesión de vinculación (código ${reason || 'desconocido'}). Intenta nuevamente.`
              job.updatedAt = Date.now()
              doneInitial('closed')
            }
          },
          onError: (message) => {
            if (pairingJobs.get(requestedPhone) !== job || job.status === 'connected') return
            job.status = 'error'
            job.error = message || 'No se pudo generar el código de vinculación.'
            job.updatedAt = Date.now()
            doneInitial('error')
          }
        }
      })
      job.handle = handle
    } catch (err) {
      if (job.timer) clearTimeout(job.timer)
      job.status = 'error'
      job.error = err?.message || 'Error iniciando el socket de vinculación.'
      job.updatedAt = Date.now()
      doneInitial('error')
    }

    await initialPromise
    return sendJson(res, 200, {
      pairing: sanitizePairingJob(job),
      subbotStatus: getSubBotStatusSummary(requestedPhone)
    })
  }

  if (method === 'GET' && pathname === '/api/subbot/pair/status') {
    const target = resolveTargetNumber(urlObj, authUser)
    const status = getSubBotStatusSummary(target)
    return sendJson(res, 200, {
      connected: status.status === 'connected',
      pairing: status.pairing,
      subbotStatus: status
    })
  }

  if (method === 'POST' && pathname === '/api/subbot/pair/cancel') {
    const target = resolveTargetNumber(urlObj, authUser)
    cleanupPairingJob(target)
    return sendJson(res, 200, { ok: true, subbotStatus: getSubBotStatusSummary(target) })
  }

  if (method === 'POST' && pathname === '/api/subbot/reconnect') {
    const target = resolveTargetNumber(urlObj, authUser)
    const sock = findSubBotSocket(target)
    if (sock && typeof sock._reconnect === 'function') {
      sock._reconnect().catch(() => {})
      return sendJson(res, 200, { ok: true, message: 'Reconectando Sub-Bot...' })
    }
    if (!hasSavedSession(target)) {
      return sendJson(res, 404, { error: 'No hay una sesión guardada para reconectar. Vincula tu Sub-Bot primero.' })
    }
    const dir = getSubBotSessionDir(target)
    MichiJadiBot({
      pathMichiJadiBot: dir,
      m: null,
      conn: global.conn,
      args: [],
      usedPrefix: '.',
      command: 'serbot',
      fromCommand: false,
      fromWeb: true
    }).catch(() => {})
    return sendJson(res, 200, { ok: true, message: 'Iniciando sesión guardada del Sub-Bot...' })
  }

  if (method === 'POST' && pathname === '/api/subbot/disconnect') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const clearSession = body.clearSession !== false
    await disconnectSubBot(target, clearSession)
    return sendJson(res, 200, { ok: true, subbotStatus: getSubBotStatusSummary(target) })
  }

  // ---- SUBBOT COMMANDS ----
  if (method === 'GET' && pathname === '/api/subbot/commands') {
    const target = resolveTargetNumber(urlObj, authUser)
    const catalog = buildCommandsCatalog(pubUser.isOwner)
    const subCfg = getSubBotConfig(target)
    return sendJson(res, 200, {
      subbotNumber: target,
      categories: catalog.categories,
      plugins: catalog.plugins,
      config: {
        disabledCategories: subCfg.disabledCategories,
        disabledPlugins: subCfg.disabledPlugins,
        disabledCommands: subCfg.disabledCommands,
        silentDisabledCommand: subCfg.silentDisabledCommand
      }
    })
  }

  if (method === 'PUT' && pathname === '/api/subbot/commands') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const patch = {}
    if (Array.isArray(body.disabledCategories)) patch.disabledCategories = body.disabledCategories
    if (Array.isArray(body.disabledPlugins)) patch.disabledPlugins = body.disabledPlugins
    if (Array.isArray(body.disabledCommands)) patch.disabledCommands = body.disabledCommands
    if (body.silentDisabledCommand !== undefined) patch.silentDisabledCommand = Boolean(body.silentDisabledCommand)
    const updated = updateSubBotConfig(target, patch)
    return sendJson(res, 200, {
      config: {
        disabledCategories: updated.disabledCategories,
        disabledPlugins: updated.disabledPlugins,
        disabledCommands: updated.disabledCommands,
        silentDisabledCommand: updated.silentDisabledCommand
      }
    })
  }

  if (method === 'PATCH' && pathname === '/api/subbot/commands/toggle') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const type = body.type
    const item = String(body.target || '').trim()
    const enabled = Boolean(body.enabled)
    if (!item) return sendJson(res, 400, { error: 'Falta el objetivo a modificar.' })
    const cur = getSubBotConfig(target)
    if (type === 'plugin') {
      const set = new Set(cur.disabledPlugins)
      if (enabled) set.delete(item)
      else set.add(item)
      const updated = updateSubBotConfig(target, { disabledPlugins: [...set] })
      return sendJson(res, 200, { config: { disabledCategories: updated.disabledCategories, disabledPlugins: updated.disabledPlugins, disabledCommands: updated.disabledCommands, silentDisabledCommand: updated.silentDisabledCommand } })
    }
    if (type === 'category') {
      const set = new Set(cur.disabledCategories)
      const cat = item.toLowerCase()
      if (enabled) set.delete(cat)
      else set.add(cat)
      const updated = updateSubBotConfig(target, { disabledCategories: [...set] })
      return sendJson(res, 200, { config: { disabledCategories: updated.disabledCategories, disabledPlugins: updated.disabledPlugins, disabledCommands: updated.disabledCommands, silentDisabledCommand: updated.silentDisabledCommand } })
    }
    if (type === 'command') {
      const set = new Set(cur.disabledCommands)
      const cmd = item.toLowerCase().replace(/^[#!./]+/, '')
      if (enabled) set.delete(cmd)
      else set.add(cmd)
      const updated = updateSubBotConfig(target, { disabledCommands: [...set] })
      return sendJson(res, 200, { config: { disabledCategories: updated.disabledCategories, disabledPlugins: updated.disabledPlugins, disabledCommands: updated.disabledCommands, silentDisabledCommand: updated.silentDisabledCommand } })
    }
    return sendJson(res, 400, { error: 'Tipo de toggle inválido (plugin, category o command).' })
  }

  if (method === 'POST' && pathname === '/api/subbot/commands/reset') {
    const target = resolveTargetNumber(urlObj, authUser)
    const updated = updateSubBotConfig(target, {
      disabledCategories: [],
      disabledPlugins: [],
      disabledCommands: [],
      silentDisabledCommand: false
    })
    return sendJson(res, 200, {
      config: {
        disabledCategories: updated.disabledCategories,
        disabledPlugins: updated.disabledPlugins,
        disabledCommands: updated.disabledCommands,
        silentDisabledCommand: updated.silentDisabledCommand
      }
    })
  }

  // ---- SUBBOT GROUPS ----
  if (method === 'GET' && pathname === '/api/subbot/groups') {
    const target = resolveTargetNumber(urlObj, authUser)
    const refresh = urlObj.searchParams.get('refresh') === '1'
    const data = await fetchGroupsForSubBot(target, authUser.phone, { refresh, isOwner: pubUser.isOwner })
    return sendJson(res, 200, data)
  }

  if (method === 'PATCH' && pathname === '/api/subbot/groups/mode') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const groupMode = body.groupMode === 'allowlist' ? 'allowlist' : 'all'
    const updated = updateSubBotConfig(target, { groupMode })
    return sendJson(res, 200, { groupMode: updated.groupMode })
  }

  if (method === 'POST' && pathname === '/api/subbot/groups/manual') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const jid = normalizeGroupJid(body.jid)
    if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido. Ejemplo: 120363012345678901@g.us' })
    const enabled = body.enabled !== false
    setSubBotGroupEnabled(target, jid, enabled)
    if (body.subject && global.db?.data?.chats) {
      if (!global.db.data.chats[jid]) global.db.data.chats[jid] = {}
      if (!global.db.data.chats[jid].subject) {
        global.db.data.chats[jid].subject = String(body.subject).trim().slice(0, 60)
      }
      global.db.write?.().catch(() => {})
    }
    const data = await fetchGroupsForSubBot(target, authUser.phone, { isOwner: pubUser.isOwner })
    return sendJson(res, 200, data)
  }

  if (method === 'POST' && pathname === '/api/subbot/groups/join') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    const sock = findSubBotSocket(target)
    if (!sock || !isActiveConnection(sock)) {
      return sendJson(res, 400, { error: 'Tu Sub-Bot debe estar conectado para unirse a un grupo.' })
    }
    const match = String(body.inviteLink || '').match(/https?:\/\/chat\.whatsapp\.com\/([0-9A-Za-z]{20,24})/i)
    if (!match) return sendJson(res, 400, { error: 'Enlace de invitación de WhatsApp inválido.' })
    const code = match[1]
    try {
      await sock.groupAcceptInvite(code)
    } catch (e) {
      if (/account_reachout_restricted/i.test(e?.message || '')) {
        const info = await sock.groupGetInviteInfo(code).catch(() => null)
        if (info?.id) {
          await sock.groupAcceptInviteV4(sock.user.jid, {
            groupJid: info.id,
            inviteCode: code,
            inviteExpiration: Math.floor(Date.now() / 1000) + 86400 * 7
          })
        } else {
          return sendJson(res, 400, { error: 'WhatsApp restringió temporalmente esta cuenta para unirse a grupos.' })
        }
      } else {
        return sendJson(res, 400, { error: e?.message || 'No se pudo unir al grupo.' })
      }
    }
    groupsCache.delete(target)
    const data = await fetchGroupsForSubBot(target, authUser.phone, { refresh: true, isOwner: pubUser.isOwner })
    return sendJson(res, 200, { ok: true, ...data })
  }

  const groupToggleMatch = pathname.match(/^\/api\/subbot\/groups\/([^/]+)\/toggle$/)
  if (method === 'PATCH' && groupToggleMatch) {
    const jid = normalizeGroupJid(decodeURIComponent(groupToggleMatch[1]))
    if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido.' })
    const target = resolveTargetNumber(urlObj, authUser)
    const body = await readJsonBody(req)
    const enabled = Boolean(body.enabled)
    setSubBotGroupEnabled(target, jid, enabled)
    return sendJson(res, 200, { ok: true, jid, enabled })
  }

  const groupOptionsMatch = pathname.match(/^\/api\/subbot\/groups\/([^/]+)\/options$/)
  if (method === 'PATCH' && groupOptionsMatch) {
    const jid = normalizeGroupJid(decodeURIComponent(groupOptionsMatch[1]))
    if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido.' })
    const target = resolveTargetNumber(urlObj, authUser)
    if (!pubUser.isOwner) {
      const data = await fetchGroupsForSubBot(target, authUser.phone, { isOwner: false })
      const grp = data.groups.find((g) => g.jid === jid)
      if (!grp || !grp.isUserAdmin) {
        return sendJson(res, 403, { error: 'Solo los administradores del grupo (o Owners) pueden cambiar estas opciones.' })
      }
    }
    const body = await readJsonBody(req)
    if (!global.db?.data) return sendJson(res, 500, { error: 'Base de datos no disponible.' })
    const chat = global.db.data.chats[jid] || (global.db.data.chats[jid] = {})
    const allowed = ['welcome', 'antiLink', 'detect', 'modoadmin', 'nsfw', 'autoresponder', 'economy', 'gacha', 'reaction', 'antifake', 'autoAceptar', 'autoRechazar']
    for (const key of allowed) {
      if (body[key] === undefined) continue
      const val = Boolean(body[key])
      chat[key] = val
      if (key === 'antiLink') chat.antilink = val
      if (key === 'modoadmin') chat.soloadmin = val
    }
    await global.db.write?.().catch(() => {})
    return sendJson(res, 200, { ok: true, jid, options: getChatOptions(jid) })
  }

  const groupLeaveMatch = pathname.match(/^\/api\/subbot\/groups\/([^/]+)\/leave$/)
  if (method === 'POST' && groupLeaveMatch) {
    const jid = normalizeGroupJid(decodeURIComponent(groupLeaveMatch[1]))
    if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido.' })
    const target = resolveTargetNumber(urlObj, authUser)
    const sock = findSubBotSocket(target)
    if (!sock || !isActiveConnection(sock)) {
      return sendJson(res, 400, { error: 'El Sub-Bot debe estar conectado para salir del grupo.' })
    }
    await sock.groupLeave(jid)
    groupsCache.delete(target)
    return sendJson(res, 200, { ok: true, jid })
  }

  const groupManualDelMatch = pathname.match(/^\/api\/subbot\/groups\/([^/]+)\/manual$/)
  if (method === 'DELETE' && groupManualDelMatch) {
    const jid = normalizeGroupJid(decodeURIComponent(groupManualDelMatch[1]))
    const target = resolveTargetNumber(urlObj, authUser)
    removeManualGroup(target, jid)
    return sendJson(res, 200, { ok: true, jid })
  }

  // ---- SUBBOT SETTINGS ----
  if (method === 'GET' && pathname === '/api/subbot/settings') {
    const target = resolveTargetNumber(urlObj, authUser)
    const subCfg = getSubBotConfig(target)
    return sendJson(res, 200, {
      subbotNumber: target,
      profile: getMergedSubBotProfile(target),
      settings: sanitizeBotSettings(getOrInitBotSettings(target)),
      silentDisabledCommand: subCfg.silentDisabledCommand
    })
  }

  if (method === 'PATCH' && pathname === '/api/subbot/settings') {
    const body = await readJsonBody(req)
    const target = resolveTargetNumber(urlObj, authUser)
    let profile = getMergedSubBotProfile(target)
    if (body.profile && typeof body.profile === 'object') {
      profile = saveSubBotProfile(target, body.profile)
    }
    const botSettings = getOrInitBotSettings(target)
    if (body.settings && typeof body.settings === 'object') {
      for (const key of ['self', 'gponly', 'antiPrivate', 'antiSpam', 'autoread', 'restrict']) {
        if (body.settings[key] !== undefined) botSettings[key] = Boolean(body.settings[key])
      }
      await global.db?.write?.().catch(() => {})
    }
    if (body.silentDisabledCommand !== undefined) {
      updateSubBotConfig(target, { silentDisabledCommand: Boolean(body.silentDisabledCommand) })
    }
    return sendJson(res, 200, {
      profile,
      settings: sanitizeBotSettings(botSettings),
      silentDisabledCommand: getSubBotConfig(target).silentDisabledCommand
    })
  }

  // ---- OWNER ADMIN ENDPOINTS ----
  if (pathname.startsWith('/api/admin/')) {
    if (!pubUser.isOwner) return sendJson(res, 403, { error: 'Acceso reservado exclusivamente a Owners de SHADOW-BOT-MD.' })

    if (method === 'GET' && pathname === '/api/admin/overview') {
      const activeList = getAllActiveSubBotSockets()
      const savedSet = getRegisteredSessionNumbers()
      const allNumbers = new Set([...activeList.map((s) => s.number), ...savedSet])
      for (const [k] of pairingJobs) allNumbers.add(k)
      const subbots = [...allNumbers]
        .map((n) => getSubBotStatusSummary(n))
        .sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || a.number.localeCompare(b.number))
      const users = stores.users.entries()
        .map(([, u]) => ({
          ...publicUser(u),
          subbotStatus: allNumbers.has(u.phone) ? getSubBotStatusSummary(u.phone).status : 'offline'
        }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      const mainOnline = isMainBotOnline()
      return sendJson(res, 200, {
        mainBot: {
          online: mainOnline,
          number: mainOnline ? normalizePhone(global.conn?.user?.id || '') : null,
          name: global.conn?.user?.name || global.botname || 'SHADOW-BOT-MD'
        },
        jadibotEnabled: isJadibotEnabled(),
        maxSubBots: cfg.maxSubBots,
        activeCount: activeList.length,
        subbots,
        users
      })
    }

    if (method === 'PATCH' && pathname === '/api/admin/jadibot') {
      const body = await readJsonBody(req)
      const enabled = Boolean(body.enabled)
      global.MichiJadibts = enabled
      stores.subbots.put('setting_jadibotmd', enabled)
      return sendJson(res, 200, { ok: true, jadibotEnabled: enabled })
    }

    if (method === 'GET' && pathname === '/api/admin/groups') {
      const activeList = getAllActiveSubBotSockets()
      const byJid = new Map()
      const allSockets = [
        ...(isMainBotOnline() ? [{ number: normalizePhone(global.conn.user.id), sock: global.conn, isMain: true }] : []),
        ...activeList.map((s) => ({ ...s, isMain: false }))
      ]
      for (const entry of allSockets) {
        let participating = {}
        try { participating = await entry.sock.groupFetchAllParticipating() } catch {}
        for (const [jid, meta] of Object.entries(participating || {})) {
          if (!jid.endsWith('@g.us')) continue
          const dbChat = global.db?.data?.chats?.[jid] || {}
          const rec = byJid.get(jid) || {
            jid,
            subject: meta?.subject || jid.split('@')[0],
            participantsCount: Array.isArray(meta?.participants) ? meta.participants.length : 0,
            primaryBot: dbChat.primaryBot ? normalizePhone(dbChat.primaryBot) : null,
            isBanned: Boolean(dbChat.isBanned),
            bots: []
          }
          rec.bots.push({
            number: entry.number,
            isMain: entry.isMain,
            name: entry.isMain ? 'Principal' : (getMergedSubBotProfile(entry.number).name || `Sub ${entry.number.slice(-4)}`),
            enabled: entry.isMain ? !rec.isBanned : isSubBotEnabledInGroup(entry.number, jid)
          })
          byJid.set(jid, rec)
        }
      }
      const groups = [...byJid.values()].sort((a, b) => a.subject.localeCompare(b.subject))
      return sendJson(res, 200, { groups })
    }

    const adminDiscMatch = pathname.match(/^\/api\/admin\/subbots\/([^/]+)\/disconnect$/)
    if (method === 'POST' && adminDiscMatch) {
      const num = normalizePhone(decodeURIComponent(adminDiscMatch[1]))
      const body = await readJsonBody(req)
      await disconnectSubBot(num, body.clearSession !== false)
      return sendJson(res, 200, { ok: true, number: num })
    }

    const adminPrimaryMatch = pathname.match(/^\/api\/admin\/groups\/([^/]+)\/primary$/)
    if (method === 'PATCH' && adminPrimaryMatch) {
      const jid = normalizeGroupJid(decodeURIComponent(adminPrimaryMatch[1]))
      if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido.' })
      const body = await readJsonBody(req)
      const chat = global.db.data.chats[jid] || (global.db.data.chats[jid] = {})
      chat.primaryBot = body.primaryBot ? `${normalizePhone(body.primaryBot)}@s.whatsapp.net` : null
      await global.db.write?.().catch(() => {})
      return sendJson(res, 200, { ok: true, jid, primaryBot: chat.primaryBot ? normalizePhone(chat.primaryBot) : null })
    }

    const adminBanMatch = pathname.match(/^\/api\/admin\/groups\/([^/]+)\/ban$/)
    if (method === 'PATCH' && adminBanMatch) {
      const jid = normalizeGroupJid(decodeURIComponent(adminBanMatch[1]))
      if (!jid) return sendJson(res, 400, { error: 'ID de grupo inválido.' })
      const body = await readJsonBody(req)
      const chat = global.db.data.chats[jid] || (global.db.data.chats[jid] = {})
      chat.isBanned = Boolean(body.isBanned)
      await global.db.write?.().catch(() => {})
      return sendJson(res, 200, { ok: true, jid, isBanned: chat.isBanned })
    }
  }

  return sendJson(res, 404, { error: 'Endpoint no encontrado.' })
}

async function disconnectSubBot(number, clearSession = true) {
  const clean = normalizePhone(number)
  cleanupPairingJob(clean)
  groupsCache.delete(clean)

  const dir = getSubBotSessionDir(clean)
  const resolved = path.resolve(dir)

  if (Array.isArray(global.conns)) {
    for (let i = global.conns.length - 1; i >= 0; i--) {
      const sock = global.conns[i]
      const sockNum = normalizePhone(sock?.user?.id || sock?.user?.jid || (sock?._sessionPath ? path.basename(sock._sessionPath) : ''))
      if (sockNum === clean || sock?._sessionPath === resolved) {
        sock._webCancelled = true
        try {
          if (clearSession && typeof sock.logout === 'function' && isActiveConnection(sock)) {
            await Promise.race([sock.logout(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {})
          }
        } catch {}
        try { sock.ev?.removeAllListeners() } catch {}
        try { sock.end?.(new Error('Disconnected from web panel')) } catch {}
        try { sock.ws?.close() } catch {}
        global.conns.splice(i, 1)
      }
    }
  }

  if (clearSession) {
    let savedConfigJson = null
    try {
      const cfgFile = path.join(dir, 'config.json')
      if (fs.existsSync(cfgFile)) savedConfigJson = fs.readFileSync(cfgFile, 'utf8')
    } catch {}
    try { clearSQLiteSession(dir) } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
    if (savedConfigJson) {
      try {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'config.json'), savedConfigJson)
      } catch {}
    }
  }
}

export async function startWebApi() {
  if (activeServer) return activeServer
  loadDotEnv()
  const cfg = getEnvConfig()
  if (!cfg.enabled) {
    console.log(chalk.gray('[WEB-API] Desactivada por WEB_API_ENABLED=false'))
    return null
  }

  let panelDir = cfg.panelDir ? path.resolve(process.cwd(), cfg.panelDir) : ''
  if (!panelDir) {
    const autoCandidates = [
      path.resolve(process.cwd(), '../Web-shadow/dist'),
      path.resolve(process.cwd(), 'web/dist')
    ]
    panelDir = autoCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || ''
  }
  const servingPanel = Boolean(panelDir && fs.existsSync(path.join(panelDir, 'index.html')))

  const server = http.createServer(async (req, res) => {
    try {
      applyCors(req, res, cfg)
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
      if (urlObj.pathname.startsWith('/api/')) {
        if (!checkApiKey(req, cfg, servingPanel)) {
          return sendJson(res, 401, { error: 'Clave API (X-API-Key) inválida o ausente.' })
        }
        await handleApi(req, res, urlObj, cfg)
        return
      }
      if (servingPanel) {
        serveStaticFile(req, res, panelDir, urlObj.pathname)
        return
      }
      sendJson(res, 200, {
        service: 'SHADOW-BOT-MD Web API',
        status: 'running',
        health: '/api/health'
      })
    } catch (err) {
      const status = Number(err?.status) || 500
      if (status >= 500) console.error('[WEB-API]', err)
      sendJson(res, status, { error: err?.message || 'Error interno del servidor.' })
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(cfg.port, cfg.host, () => resolve())
  })

  activeServer = server
  console.log(chalk.cyanBright(`\n[WEB-API] Servidor escuchando en http://${cfg.host}:${cfg.port}`))
  if (servingPanel) console.log(chalk.greenBright(`[WEB-API] Sirviendo panel web desde: ${panelDir}`))
  if (!cfg.apiKey) console.log(chalk.yellow('[WEB-API] Aviso: WEB_API_KEY no está configurada. Recomendado definirla en .env para producción.'))
  return server
}

export function stopWebApi() {
  if (!activeServer) return
  for (const num of [...pairingJobs.keys()]) cleanupPairingJob(num)
  try { activeServer.close() } catch {}
  activeServer = null
}
