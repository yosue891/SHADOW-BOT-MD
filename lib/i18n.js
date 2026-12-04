import fs from 'fs'
import path from 'path'
import { translateBatch } from './gtranslate.js'
import { createKV } from './sqlite-db.js'

const DEFAULT_LANG = 'es'
const CACHE_DIR = path.join(process.cwd(), 'database', 'i18n')
const CONFIG_FILE = path.join(CACHE_DIR, 'config.json')
const MAX_CACHE_ENTRIES = 25000
const configKV = createKV('i18n_config')
const cacheKVs = new Map()
const getLangKV = (lang) => {
    let kv = cacheKVs.get(lang)
    if (!kv) {
        kv = createKV(`i18n_${lang}`)
        cacheKVs.set(lang, kv)
    }
    return kv
}

const TEXT_KEYS = new Set([
    'text',
    'caption',
    'conversation',
    'title',
    'subtitle',
    'description',
    'displayName',
    'footer',
    'buttonText',
    'displayText',
    'display_text',
    'message',
    'messageText',
    'contentText',
    'hydratedContentText',
    'hydratedTitleText',
    'hydratedFooterText',
    'note',
    'orderTitle',
    'selectedDisplayText',
    'topLine',
    'bottomLine',
    'highlightLabel'
])

const SKIP_KEYS = new Set([
    'url',
    'sourceUrl',
    'merchant_url',
    'thumbnailUrl',
    'mediaUrl',
    'jid',
    'id',
    'newsletterJid',
    'buttonParamsJson',
    'messageParamsJson',
    'data',
    'vcard',
    'mimetype',
    'fileName',
    'copy_code',
    'payload',
    'code',
    'productImage'
])

const ENCODED_TEXT_KEYS = new Set([
    'text',
    'caption',
    'title',
    'subtitle',
    'description',
    'footer',
    'label',
    'display_text',
    'displayText',
    'prompt_text',
    'list_title',
    'button_title',
    'display_meeting_type',
    'display_bottom_sheet_header',
    'display_view_on_maps_cta_text',
    'display_manage_booking_cta_text',
    'location',
    'messageDisclaimerText',
    'orderTitle',
    'cells',
    'rows'
])

const ENCODED_SKIP_KEYS = new Set([
    'id',
    'url',
    'urls',
    'merchant_url',
    'booking_url',
    'booking_management_url',
    'copy_code',
    'phone_number',
    'email',
    'sourceUrl',
    'imagePreviewUrl',
    'imageHighResUrl',
    'component',
    'catalogId',
    'surfaceId',
    'response_id',
    '__typename',
    'variant',
    'fit',
    'children',
    'child',
    'display_language',
    'trusted_sources'
])

const caches = new Map()
const dirtyEntries = new Map()
let saveTimer = null

function loadActiveLang() {
    try {
        const stored = configKV.get('lang')
        if (typeof stored === 'string' && stored.trim()) return stored.trim().toLowerCase()
        if (fs.existsSync(CONFIG_FILE)) {
            const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'))
            if (raw && typeof raw.lang === 'string' && raw.lang.trim()) {
                const lang = raw.lang.trim().toLowerCase()
                configKV.put('lang', lang)
                return lang
            }
        }
    } catch { }
    return DEFAULT_LANG
}

let currentLang = loadActiveLang()

function setBotLang(code) {
    currentLang = String(code || DEFAULT_LANG).toLowerCase().trim()
    try { configKV.put('lang', currentLang) } catch { }
    return currentLang
}

function getBotLang() {
    return currentLang
}

function isTranslationActive() {
    return Boolean(currentLang) && currentLang !== DEFAULT_LANG
}

function cacheFile(lang) {
    return path.join(CACHE_DIR, `${lang}.json`)
}

function getCache(lang) {
    if (caches.has(lang)) return caches.get(lang)
    const kv = getLangKV(lang)
    let entries = kv.entries()
    if (!entries.length) {
        try {
            const legacy = JSON.parse(fs.readFileSync(cacheFile(lang), 'utf-8'))
            entries = Object.entries(legacy)
            if (entries.length) kv.putMany(entries.slice(-MAX_CACHE_ENTRIES), MAX_CACHE_ENTRIES)
        } catch { }
    }
    const map = new Map(entries)
    caches.set(lang, map)
    return map
}

function scheduleSave(lang, pairs) {
    if (pairs?.length) {
        let pending = dirtyEntries.get(lang)
        if (!pending) {
            pending = new Map()
            dirtyEntries.set(lang, pending)
        }
        for (const [k, v] of pairs) pending.set(k, v)
    }
    if (saveTimer) return
    saveTimer = setTimeout(() => {
        saveTimer = null
        for (const [code, pending] of dirtyEntries) {
            try {
                getLangKV(code).putMany([...pending.entries()], MAX_CACHE_ENTRIES)
            } catch { }
        }
        dirtyEntries.clear()
    }, 4000)
    if (saveTimer.unref) saveTimer.unref()
}

const SMALL_CAPS_MAP = {
    'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h',
    'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p',
    'ǫ': 'q', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'x': 'x',
    'ʏ': 'y', 'ᴢ': 'z'
}

export function unstyleFancyText(text) {
    if (typeof text !== 'string') return text

    let s = text.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))

    s = s.replace(/[ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢ]/gu, (ch) => SMALL_CAPS_MAP[ch] || ch)

    s = s.replace(/[\u24B6-\u24CF]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x24B6 + 65))
    s = s.replace(/[\u24D0-\u24E9]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x24D0 + 97))

    s = s.replace(/[\u{1D400}-\u{1D7FF}]/gu, (ch) => {
        const cp = ch.codePointAt(0)

        if (cp >= 0x1D400 && cp <= 0x1D419) return String.fromCharCode(cp - 0x1D400 + 65)
        if (cp >= 0x1D41A && cp <= 0x1D433) return String.fromCharCode(cp - 0x1D41A + 97)

        if (cp >= 0x1D434 && cp <= 0x1D44D) return String.fromCharCode(cp - 0x1D434 + 65)
        if (cp >= 0x1D44E && cp <= 0x1D467) return String.fromCharCode(cp - 0x1D44E + 97)

        if (cp >= 0x1D468 && cp <= 0x1D481) return String.fromCharCode(cp - 0x1D468 + 65)
        if (cp >= 0x1D482 && cp <= 0x1D49B) return String.fromCharCode(cp - 0x1D482 + 97)

        if (cp >= 0x1D49C && cp <= 0x1D4B5) return String.fromCharCode(cp - 0x1D49C + 65)
        if (cp >= 0x1D4B6 && cp <= 0x1D4CF) return String.fromCharCode(cp - 0x1D4B6 + 97)
        if (cp >= 0x1D4D0 && cp <= 0x1D4E9) return String.fromCharCode(cp - 0x1D4D0 + 65)
        if (cp >= 0x1D4EA && cp <= 0x1D503) return String.fromCharCode(cp - 0x1D4EA + 97)

        if (cp >= 0x1D504 && cp <= 0x1D51D) return String.fromCharCode(cp - 0x1D504 + 65)
        if (cp >= 0x1D51E && cp <= 0x1D537) return String.fromCharCode(cp - 0x1D51E + 97)
        if (cp >= 0x1D56C && cp <= 0x1D585) return String.fromCharCode(cp - 0x1D56C + 65)
        if (cp >= 0x1D586 && cp <= 0x1D59F) return String.fromCharCode(cp - 0x1D586 + 97)

        if (cp >= 0x1D538 && cp <= 0x1D551) return String.fromCharCode(cp - 0x1D538 + 65)
        if (cp >= 0x1D552 && cp <= 0x1D56B) return String.fromCharCode(cp - 0x1D552 + 97)

        if (cp >= 0x1D5A0 && cp <= 0x1D5B9) return String.fromCharCode(cp - 0x1D5A0 + 65)
        if (cp >= 0x1D5BA && cp <= 0x1D5D3) return String.fromCharCode(cp - 0x1D5BA + 97)

        if (cp >= 0x1D5D4 && cp <= 0x1D5ED) return String.fromCharCode(cp - 0x1D5D4 + 65)
        if (cp >= 0x1D5EE && cp <= 0x1D607) return String.fromCharCode(cp - 0x1D5EE + 97)

        if (cp >= 0x1D608 && cp <= 0x1D621) return String.fromCharCode(cp - 0x1D608 + 65)
        if (cp >= 0x1D622 && cp <= 0x1D63B) return String.fromCharCode(cp - 0x1D622 + 97)
        if (cp >= 0x1D63C && cp <= 0x1D655) return String.fromCharCode(cp - 0x1D63C + 65)
        if (cp >= 0x1D656 && cp <= 0x1D66F) return String.fromCharCode(cp - 0x1D656 + 97)

        if (cp >= 0x1D670 && cp <= 0x1D689) return String.fromCharCode(cp - 0x1D670 + 65)
        if (cp >= 0x1D68A && cp <= 0x1D6A3) return String.fromCharCode(cp - 0x1D68A + 97)

        if (cp >= 0x1D7CE && cp <= 0x1D7D7) return String.fromCharCode(cp - 0x1D7CE + 48)
        if (cp >= 0x1D7D8 && cp <= 0x1D7E1) return String.fromCharCode(cp - 0x1D7D8 + 48)
        if (cp >= 0x1D7E2 && cp <= 0x1D7EB) return String.fromCharCode(cp - 0x1D7E2 + 48)
        if (cp >= 0x1D7EC && cp <= 0x1D7F5) return String.fromCharCode(cp - 0x1D7EC + 48)
        if (cp >= 0x1D7F6 && cp <= 0x1D7FF) return String.fromCharCode(cp - 0x1D7F6 + 48)
        return ch
    })

    return s
}

const PROTECT_PATTERNS = [
    /https?:\/\/\S+/g,
    /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g,
    /\d{6,}@\S+/g,
    /@\d{5,}/g,
    /\{[a-zA-Z_]{2,20}\}/g,
    /%[a-zA-Z_]{2,20}%/g,
    /(?<![\w.])[.!#/][a-zA-Z][\w-]{1,20}/g
]

const TOKEN_PREFIX = 'ZQ'
const TOKEN_SUFFIX = 'QZ'
const TOKEN_RE = /ZQ\s*(\d+)\s*QZ/g

function protect(text) {
    const tokens = []
    let out = String(text || '')

    for (const re of PROTECT_PATTERNS) {
        out = out.replace(re, (match) => {
            tokens.push(match)
            return `${TOKEN_PREFIX}${tokens.length - 1}${TOKEN_SUFFIX}`
        })
    }

    out = unstyleFancyText(out)

    return { out, tokens }
}

function restore(text, tokens) {
    return String(text).replace(TOKEN_RE, (m, i) => tokens[Number(i)] ?? m)
}

function shouldTranslate(text) {
    if (typeof text !== 'string') return false
    const raw = text.trim()
    if (raw.length < 2 || raw.length > 5000) return false
    const unstyled = unstyleFancyText(raw)
    if (!/[a-záéíóúüñ]{2,}/i.test(unstyled)) return false
    if (/^[\s\W\d]+$/.test(unstyled)) return false
    return true
}

async function translateStrings(values, lang) {
    const cache = getCache(lang)
    const prepared = values.map((v) => protect(v))
    const pending = []
    const pendingIndex = []

    prepared.forEach((p, i) => {
        if (!cache.has(p.out)) {
            pending.push(p.out)
            pendingIndex.push(i)
        }
    })

    if (pending.length) {
        try {
            const added = []
            for (let i = 0; i < pending.length; i += 20) {
                const chunk = pending.slice(i, i + 20)
                const result = await translateBatch(chunk, lang, DEFAULT_LANG)
                chunk.forEach((src, k) => {
                    const dst = result[k]
                    if (dst) {
                        cache.set(src, dst)
                        added.push([src, dst])
                    }
                })
            }
            if (added.length) scheduleSave(lang, added)
        } catch (error) {
            console.error('[i18n] fallo al traducir:', error?.message || error)
        }
    }

    return prepared.map((p) => restore(cache.get(p.out) || p.out, p.tokens))
}

async function translateOutgoing(text, lang = currentLang) {
    if (!lang || lang === DEFAULT_LANG) return text
    if (!shouldTranslate(text)) return text
    const [result] = await translateStrings([text], lang)
    return result || text
}

function htmlSlots(html, push) {
    const parts = String(html).split(/(<[^>]+>)/)
    let inStyle = false

    parts.forEach((part, index) => {
        if (part.startsWith('<')) {
            if (/^<style/i.test(part)) inStyle = true
            else if (/^<\/style/i.test(part)) inStyle = false
            return
        }
        if (inStyle || !shouldTranslate(part)) return
        push({
            value: part,
            apply: (translated) => {
                parts[index] = translated
            }
        })
    })

    return () => parts.join('')
}

function collectFromObject(node, push, parentKey = null) {
    if (!node) return
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) return

    if (Array.isArray(node)) {
        node.forEach((child, i) => {
            if (typeof child === 'string') {
                if (ENCODED_TEXT_KEYS.has(parentKey) && shouldTranslate(child)) {
                    push({ value: child, apply: (t) => { node[i] = t } })
                }
            } else {
                collectFromObject(child, push, parentKey)
            }
        })
        return
    }

    if (typeof node !== 'object') return

    for (const [key, value] of Object.entries(node)) {
        if (ENCODED_SKIP_KEYS.has(key)) continue

        if (typeof value === 'string') {
            if (key === 'payload' && /<[a-z]/i.test(value)) {
                const rebuild = htmlSlots(value, push)
                push({ finalize: () => { node[key] = rebuild() } })
                continue
            }
            if (ENCODED_TEXT_KEYS.has(key) && shouldTranslate(value)) {
                push({ value, apply: (t) => { node[key] = t } })
            }
        } else {
            collectFromObject(value, push, key)
        }
    }
}

async function translateContent(content, lang = currentLang) {
    if (!lang || lang === DEFAULT_LANG) return content
    if (!content || typeof content !== 'object') return content
    if (content.__i18nDone) return content

    const slots = []
    const finalizers = []
    const push = (slot) => {
        if (slot.finalize) finalizers.push(slot.finalize)
        else slots.push(slot)
    }

    const walk = (node, key) => {
        if (!node || typeof node === 'number' || typeof node === 'boolean') return
        if (Buffer.isBuffer(node) || node instanceof Uint8Array) return

        if (Array.isArray(node)) {
            node.forEach((child, i) => {
                if (typeof child === 'string') {
                    if (TEXT_KEYS.has(key) && shouldTranslate(child)) {
                        push({ value: child, apply: (t) => { node[i] = t } })
                    }
                    return
                }
                walk(child, key)
            })
            return
        }

        if (typeof node !== 'object') return

        for (const [k, v] of Object.entries(node)) {
            if (typeof v === 'string') {
                if (k === 'buttonParamsJson' || k === 'messageParamsJson') {
                    try {
                        const parsed = JSON.parse(v)
                        collectFromObject(parsed, push)
                        finalizers.push(() => { node[k] = JSON.stringify(parsed) })
                    } catch { }
                    continue
                }

                if (k === 'data' && v.length > 32 && /^[A-Za-z0-9+/=]+$/.test(v)) {
                    try {
                        const parsed = JSON.parse(Buffer.from(v, 'base64').toString('utf-8'))
                        collectFromObject(parsed, push)
                        finalizers.push(() => {
                            node[k] = Buffer.from(JSON.stringify(parsed)).toString('base64')
                        })
                    } catch { }
                    continue
                }

                if (k === 'data' && v.trim().startsWith('{')) {
                    try {
                        const parsed = JSON.parse(v)
                        collectFromObject(parsed, push)
                        finalizers.push(() => { node[k] = JSON.stringify(parsed) })
                    } catch { }
                    continue
                }

                if (SKIP_KEYS.has(k)) continue
                if (TEXT_KEYS.has(k) && shouldTranslate(v)) {
                    push({ value: v, apply: (t) => { node[k] = t } })
                }
            } else {
                walk(v, k)
            }
        }
    }

    walk(content, null)
    if (!slots.length) {
        finalizers.forEach((fn) => fn())
        content.__i18nDone = true
        return content
    }

    const translated = await translateStrings(slots.map((s) => s.value), lang)
    slots.forEach((slot, i) => {
        if (translated[i]) slot.apply(translated[i])
    })
    finalizers.forEach((fn) => fn())

    content.__i18nDone = true
    return content
}

function cacheStats(lang = currentLang) {
    const map = caches.get(lang)
    return { lang, entries: map ? map.size : 0 }
}

export {
    DEFAULT_LANG,
    setBotLang,
    getBotLang,
    isTranslationActive,
    translateOutgoing,
    translateContent,
    translateStrings,
    cacheStats
}
