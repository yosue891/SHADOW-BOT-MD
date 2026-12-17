import { smsg } from "../lib/simple.js";
import { ingestRawViewOnce, isRawViewOnce } from "../lib/viewonce-cache.js";
import { isChatStyleEvent } from "../lib/chat-style.js";
import { rememberName, nombreFeo } from "../lib/nombres.js";
import { mejorComando, enviarDidYouMean } from "../lib/didyoumean.js";
import { setBotLang, getBotLang } from "../lib/i18n.js";
import { getGroup, invalidateGroup } from "../lib/group-cache.js";
import { isSubBotEnabledInGroup, isCommandDisabledForSubBot, getSubBotConfig } from "../lib/subbot-control.js";
import { fileURLToPath } from "url";
import path, { join } from "path";
import fs from "fs";
const isNumber = x => typeof x === "number" && !isNaN(x);
const printModule = await import("../lib/print.js").then(m => m.default).catch(() => null);

const PLUGINS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../plugins");
const AUDIO_COMMANDS = new Set(['play', 'playch', 'ytmp3', 'ytmp4', 'playvid', 'ytv', 'yt', 'spotify', 'spdl', 'audivd', 'cancion', 'canción', 'say', 'decir', 'tiktoks', 'tiktoksearch', 'ttss', 'ptvsearch', 'ptvtt', 'ttptv', 'shazam', 'whatmusic']);
const prefixCache = new Map();
const primaryRegexCache = new WeakMap();
const fallbackGroupCaches = new WeakMap();
const GROUP_METADATA_TTL = 5 * 60 * 1000;
const MAX_LID_CACHE = 5000;
let lastLidSyncTs = 0;
let lastLidSyncCount = -1;

let cachedPluginsRef = null;
let cachedPluginsLen = -1;
let cachedPluginsVer = -1;
let cachedPluginIndex = null;

global.__invalidatePrefixCache = (num) => {
    if (num) prefixCache.delete(String(num));
    else prefixCache.clear();
};

function setLidEntry(map, key, val) {
    if (map.size >= MAX_LID_CACHE && !map.has(key)) map.delete(map.keys().next().value);
    map.set(key, val);
}

function getPrimaryRegexes(prefixRegex) {
    if (!(prefixRegex instanceof RegExp)) {
        return { del: /^delprimary\b/i, set: /^setprimary\b/i };
    }
    let pair = primaryRegexCache.get(prefixRegex);
    if (!pair) {
        pair = {
            del: new RegExp(`${prefixRegex.source}delprimary\\b`, prefixRegex.flags),
            set: new RegExp(`${prefixRegex.source}setprimary\\b`, prefixRegex.flags)
        };
        primaryRegexCache.set(prefixRegex, pair);
    }
    return pair;
}

function matchPrefix(pluginPrefix, text) {
    if (pluginPrefix instanceof RegExp) {
        pluginPrefix.lastIndex = 0;
        const m = pluginPrefix.exec(text);
        return m ? [m, pluginPrefix] : [null, null];
    }
    if (Array.isArray(pluginPrefix)) {
        for (const p of pluginPrefix) {
            const regex = p instanceof RegExp ? p : new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
            regex.lastIndex = 0;
            const m = regex.exec(text);
            if (m) return [m, p];
        }
        return [null, null];
    }
    if (typeof pluginPrefix === "string") {
        const regex = new RegExp(pluginPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const m = regex.exec(text);
        return m ? [m, regex] : [null, null];
    }
    return [[], new RegExp()];
}

function getPluginIndex() {
    const plugins = global.plugins;
    if (!plugins) return { allHooks: [], beforeHooks: [], exactCommands: new Map(), regexCommands: [], customPrefixList: [] };
    const keys = Object.keys(plugins);
    const ver = global.__pluginsVersion || 0;
    if (cachedPluginsRef === plugins && cachedPluginsLen === keys.length && cachedPluginsVer === ver && cachedPluginIndex) {
        return cachedPluginIndex;
    }
    const allHooks = [];
    const beforeHooks = [];
    const exactCommands = new Map();
    const regexCommands = [];
    const customPrefixList = [];

    for (let i = 0; i < keys.length; i++) {
        const name = keys[i];
        const plugin = plugins[name];
        if (!plugin || plugin.disabled) continue;
        const entry = { name, plugin, filename: join(PLUGINS_DIR, name), hasCustomPrefix: Boolean(plugin.customPrefix) };
        if (typeof plugin.all === "function") allHooks.push(entry);
        if (typeof plugin.before === "function") beforeHooks.push(entry);
        if (entry.hasCustomPrefix) customPrefixList.push(entry);

        const cmd = plugin.command;
        if (!cmd) continue;
        if (typeof cmd === "string") {
            const k = cmd.toLowerCase();
            let list = exactCommands.get(k);
            if (!list) { list = []; exactCommands.set(k, list); }
            list.push(entry);
        } else if (Array.isArray(cmd)) {
            let hasRegex = false;
            for (const c of cmd) {
                if (typeof c === "string") {
                    const k = c.toLowerCase();
                    let list = exactCommands.get(k);
                    if (!list) { list = []; exactCommands.set(k, list); }
                    list.push(entry);
                } else if (c instanceof RegExp) {
                    hasRegex = true;
                }
            }
            if (hasRegex) regexCommands.push(entry);
        } else if (cmd instanceof RegExp) {
            regexCommands.push(entry);
        }
    }

    cachedPluginsRef = plugins;
    cachedPluginsLen = keys.length;
    cachedPluginsVer = ver;
    cachedPluginIndex = { allHooks, beforeHooks, exactCommands, regexCommands, customPrefixList };
    return cachedPluginIndex;
}

function normalizeJid(jid, conn) {
    if (!jid) return "";
    if (typeof jid === "object") jid = jid.phoneNumber || jid.jid || jid.id || jid.lid || "";
    if (typeof jid !== "string") jid = String(jid || "");
    if (!jid) return "";
    try {
        jid = conn?.decodeJid?.(jid) || jid;
    } catch { }
    return jid.trim().replace(/:\d+@/, "@").toLowerCase();
}

function jidNumber(jid, conn) {
    let normalized = normalizeJid(jid, conn);
    if (!normalized) return "";
    if (normalized.endsWith("@lid")) {
        const mapped = global.__shadowLidCache?.get(normalized);
        if (mapped && !mapped.endsWith("@lid")) {
            normalized = normalizeJid(mapped, conn);
        } else {
            return "";
        }
    }
    return normalized.split("@")[0].replace(/\D/g, "");
}

function rawNumber(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    return String(raw || "").replace(/\D/g, "");
}

function identityNumbers(jids, conn) {
    const set = new Set();
    for (const jid of (jids || [])) {
        const n = jidNumber(jid, conn);
        if (n) set.add(n);
    }
    return set;
}

function matchesNumberList(jids, list, conn) {
    if (!list?.length) return false;
    const numbers = identityNumbers(jids, conn);
    for (const entry of list) {
        const number = rawNumber(entry);
        if (number && numbers.has(number)) return true;
    }
    return false;
}

function participantIds(participant) {
    if (!participant) return [];
    const out = [];
    if (participant.id) out.push(participant.id);
    if (participant.jid) out.push(participant.jid);
    if (participant.lid) out.push(participant.lid);
    if (participant.phoneNumber) out.push(participant.phoneNumber);
    if (participant.pn) out.push(participant.pn);
    if (participant.phone) out.push(participant.phone);
    return out;
}

function messageIds(m) {
    const out = [];
    if (m?.sender) out.push(m.sender);
    if (m?.participant) out.push(m.participant);
    if (m?.key?.participantAlt) out.push(m.key.participantAlt);
    if (m?.key?.remoteJidAlt) out.push(m.key.remoteJidAlt);
    if (m?.key?.participant) out.push(m.key.participant);
    if (m?.key?.remoteJid) out.push(m.key.remoteJid);
    return out;
}

function sameIdentity(a, b, conn) {
    if (!a || !b) return false;
    const na = normalizeJid(a, conn);
    const nb = normalizeJid(b, conn);
    if (!na || !nb) return false;
    if (na === nb) return true;

    const mappedA = na.endsWith("@lid") ? (global.__shadowLidCache?.get(na) || na) : na;
    const mappedB = nb.endsWith("@lid") ? (global.__shadowLidCache?.get(nb) || nb) : nb;
    if (mappedA === mappedB) return true;

    const aa = jidNumber(mappedA, conn) || jidNumber(na, conn);
    const bb = jidNumber(mappedB, conn) || jidNumber(nb, conn);
    if (aa && bb && aa === bb) return true;
    if (aa && bb && aa.length >= 10 && bb.length >= 10 && aa.slice(-10) === bb.slice(-10)) return true;
    return false;
}

function buildParticipantLookup(participants, conn) {
    const byKey = new Map();
    for (const p of participants) {
        for (const id of participantIds(p)) {
            const norm = normalizeJid(id, conn);
            if (norm) byKey.set(norm, p);
            const num = jidNumber(norm, conn);
            if (num) {
                byKey.set(num, p);
                if (num.length >= 10) byKey.set(num.slice(-10), p);
            }
        }
    }
    return byKey;
}

function findParticipant(participants, candidates, conn, lookup) {
    if (!Array.isArray(participants) || !participants.length) return {};
    if (lookup) {
        for (const cand of candidates) {
            if (!cand) continue;
            const norm = normalizeJid(cand, conn);
            if (!norm) continue;
            const mapped = norm.endsWith("@lid") ? (global.__shadowLidCache?.get(norm) || norm) : norm;
            let hit = lookup.get(norm) || lookup.get(mapped);
            if (hit) return hit;
            const num = jidNumber(mapped, conn) || jidNumber(norm, conn);
            if (num) {
                hit = lookup.get(num) || (num.length >= 10 ? lookup.get(num.slice(-10)) : undefined);
                if (hit) return hit;
            }
        }
        return {};
    }
    const cleanCandidates = (candidates || []).filter(Boolean);
    return participants.find(p => participantIds(p).some(id => cleanCandidates.some(candidate => sameIdentity(id, candidate, conn)))) || {};
}

function normalizeParticipant(participant, conn) {
    if (!participant) return participant;
    const id = participant.id || participant.jid || participant.phoneNumber || participant.lid || "";
    const phoneNumber = participant.phoneNumber || (!normalizeJid(id, conn).endsWith("@lid") ? id : undefined);
    if (participant.lid && phoneNumber) {
        const cleanLid = normalizeJid(participant.lid, conn);
        const cleanPn = normalizeJid(phoneNumber, conn);
        if (cleanLid && cleanPn && cleanLid.endsWith("@lid") && !cleanPn.endsWith("@lid")) {
            const lidCache = global.__shadowLidCache || (global.__shadowLidCache = new Map());
            setLidEntry(lidCache, cleanLid, cleanPn);
        }
    }
    return {
        ...participant,
        jid: participant.jid || phoneNumber || participant.id || participant.lid,
        phoneNumber
    };
}

function extractDigits(jid) {
    if (!jid) return "";
    const base = String(jid).split("@")[0].split(":")[0];
    return base.replace(/\D/g, "");
}

function syncBotLidCache() {
    const now = Date.now();
    const connsLen = Array.isArray(global.conns) ? global.conns.length : 0;
    if (connsLen === lastLidSyncCount && now - lastLidSyncTs < 5000) return;
    lastLidSyncTs = now;
    lastLidSyncCount = connsLen;
    const lidCache = global.__shadowLidCache || (global.__shadowLidCache = new Map());
    const allSockets = [global.conn, ...(Array.isArray(global.conns) ? global.conns : [])].filter(Boolean);
    for (const sock of allSockets) {
        const rawId = sock.user?.id || sock.user?.jid || sock.authState?.creds?.me?.id || '';
        const num = extractDigits(rawId);
        if (!num) continue;
        const canonicalJid = `${num}@s.whatsapp.net`;
        const lidCandidates = [
            sock.user?.lid,
            sock.user?.id?.endsWith?.('@lid') ? sock.user.id : null,
            sock.authState?.creds?.me?.lid,
            sock.authState?.creds?.me?.id?.endsWith?.('@lid') ? sock.authState.creds.me.id : null,
            sock.creds?.me?.lid
        ];
        for (const rawL of lidCandidates) {
            if (rawL && typeof rawL === 'string') {
                const cleanL = rawL.trim().replace(/:\d+@/, '@').toLowerCase();
                if (cleanL.endsWith('@lid')) {
                    setLidEntry(lidCache, cleanL, canonicalJid);
                    const lNum = extractDigits(cleanL);
                    if (lNum) setLidEntry(lidCache, `${lNum}@lid`, canonicalJid);
                }
            }
        }
    }
}

function isSocketActive(sock) {
    if (!sock) return false;
    const socket = sock.ws?.socket || sock.ws;
    const readyState = socket?.readyState;
    return readyState !== 2 && readyState !== 3;
}

function isCurrentBotPrimary(primaryBotJid, conn) {
    if (!primaryBotJid || !conn) return false;
    const primaryNum = extractDigits(primaryBotJid);
    if (!primaryNum) return false;

    const candidates = [
        conn.user?.jid,
        conn.user?.id,
        conn.user?.lid,
        conn.authState?.creds?.me?.jid,
        conn.authState?.creds?.me?.id,
        conn.authState?.creds?.me?.lid,
        conn.user?.phoneNumber
    ].filter(Boolean);

    for (const cand of candidates) {
        if (sameIdentity(cand, primaryBotJid, conn)) return true;
        const candNum = extractDigits(cand);
        if (candNum && (candNum === primaryNum || candNum.endsWith(primaryNum) || primaryNum.endsWith(candNum))) {
            return true;
        }
    }
    return false;
}

function findPrimaryBotSocket(primaryBotJid) {
    if (!primaryBotJid) return null;
    const allSockets = [global.conn, ...(Array.isArray(global.conns) ? global.conns : [])].filter(Boolean);
    return allSockets.find(sock => isSocketActive(sock) && isCurrentBotPrimary(primaryBotJid, sock)) || null;
}

async function getGroupMetadataCached(conn, jid, forceFresh = false) {
    if (!jid?.endsWith("@g.us")) return { data: { participants: [] }, participants: [], lookup: null };
    const buildExtra = (metadata) => {
        const participants = (metadata.participants || []).map(p => normalizeParticipant(p, conn));
        return { participants, lookup: buildParticipantLookup(participants, conn) };
    };
    if (typeof getGroup === "function") {
        return getGroup(conn, jid, { fresh: forceFresh, ttlMs: GROUP_METADATA_TTL, buildExtra });
    }
    let groupMetadataCache = fallbackGroupCaches.get(conn);
    if (!groupMetadataCache) { groupMetadataCache = new Map(); fallbackGroupCaches.set(conn, groupMetadataCache); }
    const now = Date.now();
    const cached = groupMetadataCache.get(jid);
    if (!forceFresh && cached && now - cached.ts < GROUP_METADATA_TTL) return cached;
    const stored = conn?.chats?.[jid]?.metadata;
    let safeMetadata = null;
    try {
        const metadata = await conn.groupMetadata(jid);
        if (metadata?.participants?.length) safeMetadata = metadata;
    } catch {}
    if (!safeMetadata) safeMetadata = cached?.data || stored || { id: jid, participants: [] };
    const entry = { ts: now, data: safeMetadata, ...buildExtra(safeMetadata) };
    if (safeMetadata?.participants?.length) {
        if (!conn.chats) conn.chats = {};
        if (!conn.chats[jid]) conn.chats[jid] = { id: jid };
        conn.chats[jid].metadata = safeMetadata;
        groupMetadataCache.set(jid, entry);
    }
    return entry;
}

function isAdminParticipant(participant) {
    if (!participant) return false;
    const admin = participant.admin;
    return admin === "admin" || admin === "superadmin" || admin === "creator" || admin === true || participant.isAdmin === true || participant.isSuperAdmin === true;
}

function matchesCommand(pluginCommand, command) {
    if (pluginCommand instanceof RegExp) {
        pluginCommand.lastIndex = 0;
        return pluginCommand.test(command);
    }
    if (Array.isArray(pluginCommand)) {
        for (const cmd of pluginCommand) {
            if (cmd instanceof RegExp) {
                cmd.lastIndex = 0;
                if (cmd.test(command)) return true;
            } else if (cmd === command) {
                return true;
            }
        }
        return false;
    }
    return typeof pluginCommand === "string" && pluginCommand === command;
}

export async function handler(chatUpdate) {
    syncBotLidCache();
    this.uptime = this.uptime || Date.now();
    if (!chatUpdate || !this.user?.id) return;
    const messages = Array.isArray(chatUpdate.messages) ? chatUpdate.messages.filter(Boolean) : [];
    if (!messages.length) return;

    const hasStub = messages.some(msg => msg?.messageStubType || msg?.messageStubParameters);
    const hasTheme = messages.some(msg => isChatStyleEvent(msg));
    if (chatUpdate.type === "append" && !chatUpdate.isSynthetic && !hasStub && !hasTheme) return;

    if (messages.length > 1) {
        for (const message of messages) {
            await handler.call(this, { ...chatUpdate, messages: [message] });
        }
        return;
    }
    if (this.pushMessage) Promise.resolve(this.pushMessage(chatUpdate.messages)).catch(() => {});
    let m = messages[0];
    if (!m) return;
    try {
        if (isRawViewOnce(m)) await ingestRawViewOnce(this, m);
    } catch {}
    if (global.db.data == null) await global.loadDatabase();
    if (typeof getBotLang === 'function' && typeof setBotLang === 'function') {
        const rawBotJid = this.user?.jid || this.user?.id || '';
        const cleanBotJid = String(rawBotJid).replace(/:\d+@/, '@');
        const dbLang =
            global.db.data?.settings?.[rawBotJid]?.botLang ||
            global.db.data?.settings?.[cleanBotJid]?.botLang ||
            global.db.data?.settings?.botLang;
        const currentLang = getBotLang();
        if (dbLang && dbLang !== currentLang) {
            setBotLang(dbLang);
        } else if (currentLang && currentLang !== 'es' && !dbLang) {
            if (global.db.data?.settings) {
                global.db.data.settings.botLang = currentLang;
                if (rawBotJid) {
                    if (!global.db.data.settings[rawBotJid]) global.db.data.settings[rawBotJid] = {};
                    global.db.data.settings[rawBotJid].botLang = currentLang;
                }
            }
        }
    }
    m = smsg(this, m) || m;
    const themeMsg = isChatStyleEvent(m);
    if (themeMsg && m && !m.sender) m.sender = m.key?.participant || m.key?.remoteJid || "theme";
    if (!m || !m.sender || !m.chat || m.chat === "status@broadcast") return;
    if (m.chat.endsWith("@newsletter") && !themeMsg) return;

    const lidCache = global.__shadowLidCache || (global.__shadowLidCache = new Map());
    const learnLidPair = (a, b) => {
        if (!a || !b) return;
        const na = normalizeJid(a, this);
        const nb = normalizeJid(b, this);
        if (na.endsWith("@lid") && nb.endsWith("@s.whatsapp.net")) setLidEntry(lidCache, na, nb);
        else if (nb.endsWith("@lid") && na.endsWith("@s.whatsapp.net")) setLidEntry(lidCache, nb, na);
    };
    learnLidPair(m.key?.participant, m.key?.participantAlt);
    learnLidPair(m.key?.remoteJid, m.key?.remoteJidAlt);
    if (m.sender.endsWith("@lid")) {
        const cleanLid = normalizeJid(m.sender, this);
        if (!lidCache.has(cleanLid) && this.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const pn = await this.signalRepository.lidMapping.getPNForLID(cleanLid);
                const cleanPn = normalizeJid(pn, this);
                if (cleanPn.endsWith("@s.whatsapp.net")) setLidEntry(lidCache, cleanLid, cleanPn);
            } catch {}
        }
    }

    let prefixRegex = global.prefix;
    let usedPrefix = global.prefix || "";
    const senderNumber = (this.user.jid || this.user.id || '').split('@')[0].replace(/:\d+$/, '');
    if (!prefixCache.has(senderNumber)) {
        if (prefixCache.size > 200) prefixCache.delete(prefixCache.keys().next().value);
        prefixCache.set(senderNumber, global.prefix);
        const configPath = path.join('./Sessions/SubBot', senderNumber, 'config.json');
        try {
            let customPrefixStr = "";
            if (fs.existsSync(configPath)) {
                const config = JSON.parse(fs.readFileSync(configPath));
                if (config.prefix) customPrefixStr = config.prefix;
            }
            if (!customPrefixStr) {
                const dbPrefix = getSubBotConfig(senderNumber)?.profile?.prefix;
                if (dbPrefix) customPrefixStr = dbPrefix;
            }
            if (customPrefixStr) {
                prefixRegex = customPrefixStr === 'multi'
                    ? /^[#$@*&?,;:+×!_\-.]/
                    : new RegExp(`^(${[...customPrefixStr].map(c => c.replace(/([.*+?^${}()|[\]\\])/g, '\\$1')).join('|')})`);
                prefixCache.set(senderNumber, prefixRegex);
            }
        } catch (e) {
            console.error('🍁 Error cargando prefijo del subbot:', e);
        }
    } else {
        prefixRegex = prefixCache.get(senderNumber) || global.prefix;
    }

    m.exp = 0;
    m.coin = false;

    const user = global.db.data.users[m.sender] || (global.db.data.users[m.sender] = {
        name: m.name,
        exp: 0,
        coin: 0,
        bank: 0,
        level: 0,
        health: 100,
        genre: "",
        birth: "",
        marry: "",
        description: "",
        packstickers: null,
        premium: false,
        premiumTime: 0,
        banned: false,
        bannedReason: "",
        commands: 0,
        afk: -1,
        afkReason: "",
        warn: 0
    });

    const chat = global.db.data.chats[m.chat] || (global.db.data.chats[m.chat] = {
        isBanned: false,
        welcome: true,
        sWelcome: "",
        sBye: "",
        sGoodbye: "",
        detect: true,
        primaryBot: null,
        modoadmin: false,
        antiLink: true,
        nsfw: false,
        economy: true,
        gacha: true
    });

    if (chat.isBanned) {
        const textLower = m.text?.toLowerCase() || '';
        if (
            !textLower.startsWith('.unbanchat') &&
            !textLower.startsWith('/unbanchat') &&
            !textLower.startsWith('!unbanchat') &&
            !textLower.startsWith('.desbanearbot') &&
            !textLower.startsWith('/desbanearbot') &&
            !textLower.startsWith('!desbanearbot')
        ) {
            return;
        }
    }

    const settings = global.db.data.settings[this.user.jid] || (global.db.data.settings[this.user.jid] = {
        self: false,
        restrict: true,
        jadibotmd: true,
        antiPrivate: false,
        gponly: false
    });

    if (typeof m.text !== "string") m.text = "";

    const nuevoNombre = m.pushName || (typeof this.getName === "function" ? await Promise.resolve(this.getName(m.sender)).catch(() => "") : "");
    if (typeof nuevoNombre === "string" && nuevoNombre.trim() && !nombreFeo(nuevoNombre)) {
        if (nuevoNombre !== user.name) user.name = nuevoNombre;
        rememberName(m.sender, nuevoNombre);
        rememberName(m.key?.participant, nuevoNombre);
    }

    const groupEntry = m.isGroup ? await getGroupMetadataCached(this, m.chat) : { data: { participants: [] }, participants: [], lookup: null };
    let groupMetadata = groupEntry.data;
    let participants = groupEntry.participants;
    let participantLookup = groupEntry.lookup;

    const senderCandidates = messageIds(m);
    const botLid = this.user?.lid || this.authState?.creds?.me?.lid;
    if (!this.user?.lid && botLid) {
        if (!this.user) this.user = {};
        this.user.lid = botLid;
    }
    const rawBotNum = (this.user?.jid || this.user?.id || this.authState?.creds?.me?.id || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    const botCandidates = [
        this.user?.jid,
        this.user?.id,
        this.user?.lid,
        this.authState?.creds?.me?.lid,
        this.authState?.creds?.me?.id,
        this.authState?.creds?.me?.jid,
        this.user?.phoneNumber,
        this.user?.pn,
        rawBotNum ? `${rawBotNum}@s.whatsapp.net` : null,
        rawBotNum ? `${rawBotNum}@c.us` : null
    ].filter(Boolean);
    let userGroup = m.isGroup ? findParticipant(participants, senderCandidates, this, participantLookup) : {};
    let botGroup = m.isGroup ? findParticipant(participants, botCandidates, this, participantLookup) : {};

    const senderIdentity = [...senderCandidates, ...participantIds(userGroup)];
    const isROwner = matchesNumberList(senderIdentity, global.owner, this);
    const isOwner = isROwner || m.fromMe;
    const isMods = isROwner || matchesNumberList(senderIdentity, global.mods, this);
    const isPrems = isROwner || matchesNumberList(senderIdentity, global.prems, this) || user.premium;

    if (opts["nyimak"]) return;
    if (!m.fromMe && !isMods && settings.self) return;
    if (!m.fromMe && !isMods && settings.gponly && !m.chat.endsWith("g.us") && !/code|p|ping|qr|estado|status|infobot|botinfo|report|reportar|invite|join|logout|suggest|help|menu/gim.test(m.text)) return;
    if (opts["swonly"] && m.chat !== "status@broadcast") return;
    if (m.isBaileys && !themeMsg) return;

    const mainBotNum = extractDigits(global.conn?.user?.jid || global.conn?.user?.id || "");
    const isSubBotInstance = Boolean(
        senderNumber && (
            (Array.isArray(global.conns) && global.conns.includes(this)) ||
            (global.conn && this !== global.conn && senderNumber !== mainBotNum)
        )
    );
    if (isSubBotInstance && m.isGroup && !isSubBotEnabledInGroup(senderNumber, m.chat)) return;

    if (chat.primaryBot && !isCurrentBotPrimary(chat.primaryBot, this)) {
        const primaryConn = findPrimaryBotSocket(chat.primaryBot);
        if (primaryConn) return;
        const primaryRe = getPrimaryRegexes(prefixRegex);
        if (!primaryRe.del.test(m.text) && !primaryRe.set.test(m.text)) return;
    }

    m.exp += Math.ceil(Math.random() * 10);

    let isRAdmin = userGroup?.admin === "superadmin" || userGroup?.isSuperAdmin === true;
    let isAdmin = isAdminParticipant(userGroup);
    let isBotAdmin = isAdminParticipant(botGroup);

    const liveChat = global.db?.data?.chats?.[m.chat] || chat;
    const modoAdminOn = liveChat?.modoadmin === true || liveChat?.modoadmin === 1 || liveChat?.modoadmin === "on" || liveChat?.modoadmin === "true" || liveChat?.soloadmin === true;
    if (m.isGroup && modoAdminOn && !m.messageStubType && !m.fromMe && !isOwner && !isMods && !isROwner) {
        if (!isAdmin) {
            for (const p of participants || []) {
                if (!isAdminParticipant(p)) continue;
                if (participantIds(p).some(id => senderCandidates.some(s => sameIdentity(id, s, this)))) {
                    isAdmin = true;
                    userGroup = p;
                    break;
                }
            }
        }
        if (!isAdmin) return;
    }

    const index = getPluginIndex();
    const defaultPrefix = prefixRegex || this.prefix || global.prefix;
    const defaultMatch = matchPrefix(defaultPrefix, m.text);

    for (let i = 0; i < index.allHooks.length; i++) {
        const { name, plugin, filename } = index.allHooks[i];
        try {
            await plugin.all.call(this, m, { chatUpdate, __dirname: PLUGINS_DIR, __filename: filename, user, chat, settings });
        } catch (err) {
            console.error(`Error en plugin all (${name}):`, err);
        }
    }

    const skippedByBefore = new Set();
    for (let i = 0; i < index.beforeHooks.length; i++) {
        const { name, plugin, filename, hasCustomPrefix } = index.beforeHooks[i];
        if (!opts["restrict"] && plugin.tags?.includes("admin")) continue;
        const match = hasCustomPrefix ? matchPrefix(plugin.customPrefix, m.text) : defaultMatch;
        try {
            if (await plugin.before.call(this, m, {
                match,
                conn: this,
                participants,
                groupMetadata,
                user: userGroup,
                bot: botGroup,
                isROwner,
                isOwner,
                isMods,
                isRAdmin,
                isAdmin,
                isBotAdmin,
                isPrems,
                chatUpdate,
                __dirname: PLUGINS_DIR,
                __filename: filename,
                chat,
                settings
            })) skippedByBefore.add(name);
        } catch (err) {
            console.error(`Error en plugin before (${name}):`, err);
            skippedByBefore.add(name);
        }
    }

    const candidates = [];
    const seenCandidates = new Set();
    const defaultUsedPrefix = (defaultMatch[0] || "")[0];

    if (defaultUsedPrefix) {
        const noPrefix = m.text.replace(defaultUsedPrefix, "");
        const parts = noPrefix.trim().split(" ").filter(Boolean);
        const cmd = (parts[0] || "").toLowerCase();
        const args = parts.slice(1);
        const text = args.join(" ");

        const exactList = index.exactCommands.get(cmd);
        if (exactList) {
            for (const entry of exactList) {
                if (!entry.hasCustomPrefix && !seenCandidates.has(entry.name)) {
                    seenCandidates.add(entry.name);
                    candidates.push({ entry, match: defaultMatch, usedPrefix: defaultUsedPrefix, noPrefix, command: cmd, args, text });
                }
            }
        }
        for (const entry of index.regexCommands) {
            if (!entry.hasCustomPrefix && !seenCandidates.has(entry.name) && matchesCommand(entry.plugin.command, cmd)) {
                seenCandidates.add(entry.name);
                candidates.push({ entry, match: defaultMatch, usedPrefix: defaultUsedPrefix, noPrefix, command: cmd, args, text });
            }
        }
    }

    for (const entry of index.customPrefixList) {
        if (seenCandidates.has(entry.name)) continue;
        const match = matchPrefix(entry.plugin.customPrefix, m.text);
        const up = (match[0] || "")[0];
        if (!up) continue;
        const noPrefix = m.text.replace(up, "");
        const parts = noPrefix.trim().split(" ").filter(Boolean);
        const cmd = (parts[0] || "").toLowerCase();
        if (!matchesCommand(entry.plugin.command, cmd)) continue;
        const args = parts.slice(1);
        seenCandidates.add(entry.name);
        candidates.push({ entry, match, usedPrefix: up, noPrefix, command: cmd, args, text: args.join(" ") });
    }

    let comandoEjecutado = false;
    for (const item of candidates) {
        const { entry, match, noPrefix, command, args, text } = item;
        usedPrefix = item.usedPrefix;
        const { name, plugin, filename } = entry;
        if (skippedByBefore.has(name)) continue;
        if (!opts["restrict"] && plugin.tags?.includes("admin")) continue;

        global.comando = command;

        if (isSubBotInstance && isCommandDisabledForSubBot(senderNumber, { pluginName: name, command, plugin })) {
            const subCfg = getSubBotConfig(senderNumber);
            if (!subCfg.silentDisabledCommand) {
                await this.reply(m.chat, `> 🔒 El comando *${usedPrefix}${command}* está desactivado en este Sub-Bot.`, m).catch(() => {});
            }
            comandoEjecutado = true;
            break;
        }

        if (chat.isBanned && !isMods && name !== "group-banchat.js") {
            if (!chat.primaryBot || isCurrentBotPrimary(chat.primaryBot, this)) {
                await this.reply(m.chat, `🎄❄️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ El bot *${settings.botname}* descansa bajo la nieve en este grupo.\n\n> ✦ Un *administrador* puede activarlo con:\n> » *${usedPrefix}bot on* 🎅`, m);
                return;
            }
        }

        if (user.banned && !isMods && m.text) {
            if (!chat.primaryBot || isCurrentBotPrimary(chat.primaryBot, this)) {
                await this.reply(m.chat, `🎅❄️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Estás en la lista de carbón (baneado), no puedes usar comandos en este bot.\n\n> ● *Razón ›* ${user.bannedReason}\n\n> 🎄 Si tienes pruebas de que es una confusión, contacta al creador.`, m);
                return;
            }
        }

        if ((liveChat?.modoadmin === true || liveChat?.modoadmin === "on" || liveChat?.soloadmin === true) && !isOwner && !isROwner && !isMods && m.isGroup && !isAdmin && !m.fromMe) return;

        if (plugin.rowner && !isROwner) { await global.dfail("rowner", m, this); continue; }
        if (plugin.owner && !isOwner) { await global.dfail("owner", m, this); continue; }
        if (plugin.mods && !isMods) { await global.dfail("mods", m, this); continue; }
        if (plugin.premium && !isPrems) { await global.dfail("premium", m, this); continue; }
        if (plugin.group && !m.isGroup) { await global.dfail("group", m, this); continue; }

        if (plugin.admin && !isAdmin && m.isGroup) {
            try {
                const fresh = await getGroupMetadataCached(this, m.chat, true);
                if (fresh.data?.participants?.length) {
                    groupMetadata = fresh.data;
                    participants = fresh.participants;
                    participantLookup = fresh.lookup;
                    userGroup = findParticipant(participants, senderCandidates, this, participantLookup);
                    if (isAdminParticipant(userGroup)) {
                        isAdmin = true;
                        isRAdmin = userGroup?.admin === "superadmin" || userGroup?.isSuperAdmin === true;
                    }
                }
            } catch {}
        }

        if (plugin.admin && !isAdmin && !isOwner && !isROwner) { await global.dfail("admin", m, this); continue; }

        if (plugin.botAdmin && !isBotAdmin && m.isGroup) {
            try {
                const fresh = await getGroupMetadataCached(this, m.chat, true);
                if (fresh.data?.participants?.length) {
                    groupMetadata = fresh.data;
                    participants = fresh.participants;
                    participantLookup = fresh.lookup;
                    botGroup = findParticipant(participants, botCandidates, this, participantLookup);
                    if (isAdminParticipant(botGroup)) isBotAdmin = true;
                }
            } catch {}
        }

        if (plugin.botAdmin && !isBotAdmin) { await global.dfail("botAdmin", m, this); continue; }
        if (plugin.private && m.isGroup) { await global.dfail("private", m, this); continue; }

        if (plugin.coin && isNumber(plugin.coin) && plugin.coin > 0) {
            if (user.coin < plugin.coin) {
                await this.reply(m.chat, `> 🎄 🪙 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ No posees suficientes *${global.currency}* para este comando navideño.\n> » Necesitas: *${plugin.coin}* | Tu cofre: *${user.coin}* 🎅`, m);
                continue;
            }
            user.coin -= plugin.coin;
            await this.reply(m.chat, `> 🎄 🪙 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 ]* Se usaron *${plugin.coin} ${global.currency}* para ejecutar *${usedPrefix}${command}*.\n> » *_Saldo restante: ${user.coin} ${global.currency}._* ❄️`, m);
        }

        m.isCommand = true;
        m.exp += plugin.exp ? parseInt(plugin.exp) : 10;

        if (this.readMessages && m.key) {
            Promise.resolve(this.readMessages([m.key])).catch(() => {});
        }
        if (this.sendPresenceUpdate) {
            Promise.resolve(this.sendPresenceUpdate(AUDIO_COMMANDS.has(command) ? 'recording' : 'composing', m.chat)).catch(() => {});
        }

        const pluginCtx = {
            match,
            usedPrefix,
            noPrefix,
            args,
            command,
            text,
            conn: this,
            participants,
            groupMetadata,
            user: userGroup,
            bot: botGroup,
            isROwner,
            isOwner,
            isMods,
            isRAdmin,
            isAdmin,
            isBotAdmin,
            isPrems,
            chatUpdate,
            __dirname: PLUGINS_DIR,
            __filename: filename,
            chat,
            settings
        };

        try {
            await plugin.call(this, m, pluginCtx);
            if (typeof plugin.after === "function") {
                await plugin.after.call(this, m, pluginCtx);
            }
            user.commands = (user.commands || 0) + 1;
            comandoEjecutado = true;
        } catch (err) {
            m.error = err;
            console.error(err);
            try {
                await this.reply(m.chat, `🎄❄️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Una ventisca mágica impidió ejecutar *${usedPrefix}${command}*.\n> 🎁 Detalle: ${err?.message || 'Fallo interno en el sistema navideño.'}`, m);
            } catch (replyError) {
                console.error('No se pudo enviar el error del comando:', replyError);
            }
        } finally {
            if (this.sendPresenceUpdate) {
                Promise.resolve(this.sendPresenceUpdate('paused', m.chat)).catch(() => {});
            }
        }
        break;
    }

    if (!comandoEjecutado && defaultUsedPrefix && m.isGroup !== undefined) {
        const raw = String(m.text || "").trim();
        const soloPuntos = /^[.\-#!\/]+$/.test(raw);
        const noPrefixTry = defaultUsedPrefix ? raw.replace(defaultUsedPrefix, "") : raw;
        const escrito = (noPrefixTry.trim().split(/\s+/)[0] || "").toLowerCase();
        if (!soloPuntos && escrito.length >= 1 && /^[a-z0-9áéíóúüñ_-]+$/i.test(escrito)) {
            const lista = [...index.exactCommands.keys()];
            const sugerido = mejorComando(escrito, lista);
            try {
                await enviarDidYouMean(this, m, { usedPrefix: defaultUsedPrefix, escrito, sugerido });
            } catch (e) {
                console.warn("[didyoumean]", e?.message || e);
            }
        }
    }

    if (m.sender && user) user.exp += m.exp;
    if (!opts["noprint"] && m.isCommand) await printModule?.(m, this).catch(err => console.warn(err));
}

global.dfail = (type, m, conn) => {
    const msg = {
        rowner: `> 🎄 🎅 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ El comando *${global.comando}* está reservado solo para el Creador Supremo. ⭐`,
        owner: `> 🎄 🎅 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ El comando *${global.comando}* solo puede ser ejecutado por los dueños del bot. ❄️`,
        mods: `> 🎄 ⛄ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ El comando *${global.comando}* requiere el rango de Moderador Navideño. ✨`,
        premium: `> 🎄 🎁 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ El regalo de *${global.comando}* está reservado únicamente para usuarios Premium. ⭐`,
        group: `> 🎄 🏰 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Este comando *${global.comando}* solo puede usarse dentro de un Grupo Navideño. ❄️`,
        private: `> 🎄 ✉️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Este comando *${global.comando}* debe realizarse en el chat privado. 🎅`,
        admin: `> 🎄 ⚔️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Solo los Administradores del grupo pueden usar *${global.comando}*. ❄️`,
        botAdmin: `> 🎄 🛡️ *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Para entregar la magia de *${global.comando}*, el bot debe ser Administrador del grupo. 🎅`,
        restrict: `> 🎄 🚫 *[ 𝐒𝐇𝐀𝐃𝐎𝐖 𝐆𝐀𝐑𝐃𝐄𝐍 • 𝐍𝐀𝐕𝐈𝐃𝐀𝐃 ]*\n> ❄️ Esta función se encuentra temporalmente desactivada en la temporada navideña. 🎁`
    }[type];
    if (msg) return conn.reply(m.chat, msg, m).then(() => m.react('🎄'));
};

export async function participantsUpdate({ id, participants, action, author }) {
    if (id && typeof invalidateGroup === "function") invalidateGroup(this, id);
    if (!id || !Array.isArray(participants) || !participants.length) return;
    if (action !== 'add' && action !== 'remove' && action !== 'leave') return;

    const stubType = action === 'add' ? 27 : (action === 'leave' ? 32 : 28);

    const normalizedParticipants = participants.map(p => {
        if (!p) return '';
        if (typeof p === 'object') return p.phoneNumber || p.id || p.jid || p.lid || '';
        return String(p).trim();
    }).filter(p => p && p !== '[object Object]');

    if (!normalizedParticipants.length) return;

    const firstJid = normalizedParticipants[0];
    const cleanAuthor = typeof author === 'string' && author && author !== '[object Object]'
        ? author
        : (firstJid || id);

    const fakeMessage = {
        key: {
            remoteJid: id,
            fromMe: false,
            id: `STUB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            participant: cleanAuthor
        },
        messageStubType: stubType,
        messageStubParameters: normalizedParticipants,
        chat: id,
        isGroup: true,
        sender: cleanAuthor
    };

    await handler.call(this, {
        type: 'notify',
        isSynthetic: true,
        messages: [fakeMessage]
    });
}
