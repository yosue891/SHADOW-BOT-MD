import fs from 'fs'
import path from 'path'
import { createKV } from './sqlite-db.js'

const configCache = new Map()
let _stores = null
let _customStoreFactory = null

export function setControlStoreFactory(factory) {
  _customStoreFactory = factory
  _stores = null
  configCache.clear()
}

export function getControlStores() {
  if (_stores) return _stores
  const make = _customStoreFactory || createKV
  _stores = {
    subbotCfg: make('web_subbot_cfg'),
    users: make('web_users'),
    sessions: make('web_sessions'),
    subbots: make('subbots')
  }
  return _stores
}

export function normalizePhone(value) {
  let digits = String(value || '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '')
  if (digits.startsWith('00') && digits.length > 10) digits = digits.slice(2)
  return digits
}

export function isValidPhone(value) {
  const d = normalizePhone(value)
  return d.length >= 8 && d.length <= 15
}

export function normalizeGroupJid(jid) {
  const clean = String(jid || '').trim()
  if (!clean) return ''
  if (clean.endsWith('@g.us')) return clean
  if (/^\d{6,}(?:-\d+)?$/.test(clean)) return `${clean}@g.us`
  return ''
}

function uniqueStrings(arr, transform = (x) => x) {
  if (!Array.isArray(arr)) return []
  const seen = new Set()
  const out = []
  for (const item of arr) {
    const v = transform(String(item || '').trim())
    if (v && !seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  return out
}

function defaultConfig(number) {
  return {
    number,
    groupMode: 'all',
    disabledGroups: [],
    enabledGroups: [],
    disabledCategories: [],
    disabledPlugins: [],
    disabledCommands: [],
    silentDisabledCommand: false,
    profile: {
      name: '',
      prefix: '',
      banner: ''
    },
    updatedAt: Date.now()
  }
}

function normalizeConfig(number, raw) {
  const base = defaultConfig(number)
  if (!raw || typeof raw !== 'object') return base
  return {
    number,
    groupMode: raw.groupMode === 'allowlist' ? 'allowlist' : 'all',
    disabledGroups: uniqueStrings(raw.disabledGroups, normalizeGroupJid),
    enabledGroups: uniqueStrings(raw.enabledGroups, normalizeGroupJid),
    disabledCategories: uniqueStrings(raw.disabledCategories, (s) => s.toLowerCase()),
    disabledPlugins: uniqueStrings(raw.disabledPlugins, (s) => s.replace(/\\/g, '/').replace(/^\.\//, '')),
    disabledCommands: uniqueStrings(raw.disabledCommands, (s) => s.toLowerCase().replace(/^[#!./]+/, '')),
    silentDisabledCommand: Boolean(raw.silentDisabledCommand),
    profile: {
      name: typeof raw.profile?.name === 'string' ? raw.profile.name.slice(0, 60) : '',
      prefix: typeof raw.profile?.prefix === 'string' ? raw.profile.prefix.slice(0, 12) : '',
      banner: typeof raw.profile?.banner === 'string' ? raw.profile.banner.slice(0, 500) : ''
    },
    updatedAt: Number(raw.updatedAt) || Date.now()
  }
}

function compileEntry(cfg) {
  return {
    cfg,
    disabledGroupsSet: new Set(cfg.disabledGroups),
    enabledGroupsSet: new Set(cfg.enabledGroups),
    disabledCategoriesSet: new Set(cfg.disabledCategories),
    disabledPluginsSet: new Set(cfg.disabledPlugins),
    disabledCommandsSet: new Set(cfg.disabledCommands)
  }
}

function getEntry(number) {
  const clean = normalizePhone(number)
  if (!clean) return compileEntry(defaultConfig(''))
  const cached = configCache.get(clean)
  if (cached) return cached
  let stored = null
  try {
    stored = getControlStores().subbotCfg.get(clean)
  } catch {}
  const entry = compileEntry(normalizeConfig(clean, stored))
  if (configCache.size > 500) configCache.delete(configCache.keys().next().value)
  configCache.set(clean, entry)
  return entry
}

export function invalidateSubBotConfig(number) {
  if (number) configCache.delete(normalizePhone(number))
  else configCache.clear()
}

export function getSubBotConfig(number) {
  return getEntry(number).cfg
}

export function updateSubBotConfig(number, patch = {}) {
  const clean = normalizePhone(number)
  if (!clean) throw new Error('Número de Sub-Bot inválido')
  const current = getSubBotConfig(clean)
  const merged = normalizeConfig(clean, {
    ...current,
    ...patch,
    profile: patch.profile ? { ...current.profile, ...patch.profile } : current.profile,
    updatedAt: Date.now()
  })
  getControlStores().subbotCfg.put(clean, merged)
  configCache.set(clean, compileEntry(merged))
  return merged
}

export function isSubBotEnabledInGroup(number, groupJid) {
  const jid = normalizeGroupJid(groupJid)
  if (!jid) return true
  const entry = getEntry(number)
  if (entry.cfg.groupMode === 'allowlist') {
    return entry.enabledGroupsSet.has(jid)
  }
  return !entry.disabledGroupsSet.has(jid)
}

export function setSubBotGroupEnabled(number, groupJid, enabled) {
  const clean = normalizePhone(number)
  const jid = normalizeGroupJid(groupJid)
  if (!clean || !jid) throw new Error('Número o ID de grupo inválido')
  const cfg = getSubBotConfig(clean)
  const disabled = new Set(cfg.disabledGroups)
  const allow = new Set(cfg.enabledGroups)
  if (enabled) {
    disabled.delete(jid)
    allow.add(jid)
  } else {
    disabled.add(jid)
    allow.delete(jid)
  }
  return updateSubBotConfig(clean, {
    disabledGroups: [...disabled],
    enabledGroups: [...allow]
  })
}

export function removeManualGroup(number, groupJid) {
  const clean = normalizePhone(number)
  const jid = normalizeGroupJid(groupJid)
  if (!clean || !jid) return getSubBotConfig(clean)
  const cfg = getSubBotConfig(clean)
  return updateSubBotConfig(clean, {
    disabledGroups: cfg.disabledGroups.filter((g) => g !== jid),
    enabledGroups: cfg.enabledGroups.filter((g) => g !== jid)
  })
}

export function isCommandDisabledForSubBot(number, { pluginName, command, plugin } = {}) {
  const entry = getEntry(number)
  if (
    entry.disabledPluginsSet.size === 0 &&
    entry.disabledCategoriesSet.size === 0 &&
    entry.disabledCommandsSet.size === 0
  ) {
    return false
  }
  const rel = String(pluginName || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (rel && entry.disabledPluginsSet.has(rel)) return true
  const folder = rel.includes('/') ? rel.split('/')[0].toLowerCase() : ''
  if (folder && entry.disabledCategoriesSet.has(folder)) return true
  if (Array.isArray(plugin?.tags)) {
    for (const tag of plugin.tags) {
      if (entry.disabledCategoriesSet.has(String(tag || '').toLowerCase())) return true
    }
  }
  const cmd = String(command || '').toLowerCase()
  if (cmd && entry.disabledCommandsSet.has(cmd)) return true
  return false
}

export function getSubBotSessionDir(number) {
  const clean = normalizePhone(number)
  const jadiDir = global.jadi || 'Sessions/SubBot'
  return path.resolve(process.cwd(), jadiDir, clean)
}

export function readSubBotFileConfig(number) {
  const clean = normalizePhone(number)
  if (!clean) return {}
  const cfgPath = path.join(getSubBotSessionDir(clean), 'config.json')
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
      if (parsed && typeof parsed === 'object') return parsed
    }
  } catch {}
  return {}
}

export function getMergedSubBotProfile(number) {
  const clean = normalizePhone(number)
  const fileCfg = readSubBotFileConfig(clean)
  const dbProfile = getSubBotConfig(clean).profile || {}
  return {
    name: fileCfg.name || dbProfile.name || '',
    prefix: fileCfg.prefix || dbProfile.prefix || '',
    banner: fileCfg.banner || dbProfile.banner || ''
  }
}

export function saveSubBotProfile(number, patch = {}) {
  const clean = normalizePhone(number)
  if (!clean) throw new Error('Número inválido')
  const current = getMergedSubBotProfile(clean)
  const next = {
    name: patch.name !== undefined ? String(patch.name || '').trim().slice(0, 60) : current.name,
    prefix: patch.prefix !== undefined ? String(patch.prefix || '').trim().toLowerCase().slice(0, 12) : current.prefix,
    banner: patch.banner !== undefined ? String(patch.banner || '').trim().slice(0, 500) : current.banner
  }
  if (next.banner && !/^https?:\/\//i.test(next.banner)) {
    throw new Error('La URL del banner debe comenzar con http:// o https://')
  }

  updateSubBotConfig(clean, { profile: next })

  const dir = getSubBotSessionDir(clean)
  try {
    fs.mkdirSync(dir, { recursive: true })
    const cfgPath = path.join(dir, 'config.json')
    const existing = readSubBotFileConfig(clean)
    const updated = { ...existing }
    if (next.name) updated.name = next.name
    else delete updated.name
    if (next.prefix) updated.prefix = next.prefix
    else delete updated.prefix
    if (next.banner) updated.banner = next.banner
    else delete updated.banner
    fs.writeFileSync(cfgPath, JSON.stringify(updated, null, 2))
  } catch {}

  if (patch.prefix !== undefined) {
    global.__invalidatePrefixCache?.(clean)
  }
  return next
}

export function restoreSubBotProfileToDisk(number) {
  const clean = normalizePhone(number)
  if (!clean) return
  const dbProfile = getSubBotConfig(clean).profile
  if (!dbProfile || (!dbProfile.name && !dbProfile.prefix && !dbProfile.banner)) return
  const fileCfg = readSubBotFileConfig(clean)
  if (fileCfg.name || fileCfg.prefix || fileCfg.banner) return
  try {
    saveSubBotProfile(clean, dbProfile)
  } catch {}
}

export function isOwnerPhone(number) {
  const clean = normalizePhone(number)
  if (!clean || !Array.isArray(global.owner)) return false
  return global.owner.some((entry) => {
    const raw = Array.isArray(entry) ? entry[0] : entry
    return normalizePhone(raw) === clean
  })
}
