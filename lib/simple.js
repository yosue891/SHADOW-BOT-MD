import path from 'path'
import { toAudio } from './converter.js'
import chalk from 'chalk'
import fetch from 'node-fetch'
import PhoneNumber from 'awesome-phonenumber'
import fs from 'fs'
import util from 'util'
import { fileTypeFromBuffer } from 'file-type'
import { format } from 'util'
import { fileURLToPath } from 'url'
import store from './store.js'
import * as Jimp from 'jimp'
import pino from 'pino'
import * as baileys from "@whiskeysockets/baileys"
import $protobuf from "protobufjs/minimal.js"
import { isTranslationActive, getBotLang, setBotLang, translateContent, translateOutgoing } from './i18n.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function getCurrentProto() {
    try {
        const rootProto = $protobuf.roots?.["default"]?.proto
        if (rootProto?.WebMessageInfo) return rootProto
    } catch {}
    return proto
}

const {
  makeWASocket: _makeWaSocket,
  proto,
  downloadContentFromMessage,
  jidDecode,
  areJidsSameUser,
  generateWAMessage,
  generateForwardMessageContent,
  generateWAMessageFromContent,
  WAMessageStubType,
  extractMessageContent,
  getAggregateVotesInPollMessage,
  prepareWAMessageMedia,
  WA_DEFAULT_EPHEMERAL,
  getBizNodeForMessage
} = baileys;

function ensureInteractiveMessageVersions(message) {
    if (!message || typeof message !== "object") return;
    let content = message;
    for (let i = 0; i < 6 && content && typeof content === "object"; i++) {
        const inner = content.ephemeralMessage ||
            content.viewOnceMessage ||
            content.viewOnceMessageV2 ||
            content.viewOnceMessageV2Extension ||
            content.documentWithCaptionMessage ||
            content.deviceSentMessage;
        if (!inner?.message) break;
        content = inner.message;
    }
    const interactive = content?.interactiveMessage;
    if (!interactive || typeof interactive !== "object") return;
    if (interactive.nativeFlowMessage && interactive.nativeFlowMessage.messageVersion == null) {
        interactive.nativeFlowMessage.messageVersion = 1;
    }
    if (interactive.carouselMessage) {
        if (interactive.carouselMessage.messageVersion == null) {
            interactive.carouselMessage.messageVersion = 1;
        }
        if (Array.isArray(interactive.carouselMessage.cards)) {
            for (const card of interactive.carouselMessage.cards) {
                if (card?.nativeFlowMessage && card.nativeFlowMessage.messageVersion == null) {
                    card.nativeFlowMessage.messageVersion = 1;
                }
            }
        }
    }
}

function buildBugleysHeaderFromLegacy(message) {
    const header = {};
    if (message.title) header.title = message.title;
    if (message.subtitle) header.subtitle = message.subtitle;
    if (message.image) header.image = message.image;
    else if (message.video) header.video = message.video;
    else if (message.document) {
        header.document = message.document;
        header.mimetype = message.mimetype || "application/octet-stream";
        if (message.fileName) header.fileName = message.fileName;
    } else if (message.location) {
        header.location = message.location;
    } else if (message.jpegThumbnail) {
        header.jpegThumbnail = message.jpegThumbnail;
    }
    return Object.keys(header).length ? header : undefined;
}

function normalizeLegacyReplyButtons(buttons) {
    return buttons.filter(Boolean).map((btn, idx) => {
        if (Array.isArray(btn)) {
            return { text: String(btn[0] ?? ""), id: String(btn[1] ?? btn[0] ?? `btn_${idx}`) };
        }
        if (btn && typeof btn === "object") {
            if ("text" in btn && "id" in btn) {
                return { text: String(btn.text), id: String(btn.id) };
            }
            if (btn.buttonId !== undefined || btn.buttonText !== undefined) {
                return {
                    id: String(btn.buttonId ?? `btn_${idx}`),
                    text: String(btn.buttonText?.displayText ?? btn.buttonText ?? btn.buttonId ?? "")
                };
            }
        }
        return btn;
    });
}

function normalizeLegacyNativeFlowButtons(buttons) {
    return buttons.filter(Boolean).map((b) => {
        if (b && typeof b === "object" && "type" in b) return b;
        return {
            name: b.name,
            buttonParamsJson: typeof b.buttonParamsJson === "string"
                ? b.buttonParamsJson
                : JSON.stringify(b.buttonParamsJson ?? b.params ?? {})
        };
    });
}

export function makeWASocket(connectionOptions, options = {}) {

    const conn = (global.opts["legacy"] ? makeWALegacySocket : _makeWaSocket)(
        connectionOptions,
    );

    if (conn?.ws && !("readyState" in conn.ws)) {
        try {
            Object.defineProperty(conn.ws, "readyState", {
                get() {
                    if (this.socket && typeof this.socket.readyState === "number") return this.socket.readyState;
                    if (this.isOpen) return 1;
                    if (this.isConnecting) return 0;
                    if (this.isClosing) return 2;
                    return 3;
                },
                configurable: true
            });
        } catch {}
    }

    const metadataRequests = new Map();
    const fetchGroupMetadata = conn.groupMetadata.bind(conn);
    conn.groupMetadata = function (jid) {
        if (metadataRequests.has(jid)) return metadataRequests.get(jid);
        const request = Promise.resolve().then(() => fetchGroupMetadata(jid));
        metadataRequests.set(jid, request);
        const clear = () => { if (metadataRequests.get(jid) === request) metadataRequests.delete(jid); };
        request.then(clear, clear);
        return request;
    };

    const _origSendMessage = conn.sendMessage.bind(conn);

    const _nonTextKeys = [
        "image", "video", "document", "audio", "sticker", "sound",
        "contacts", "contact", "location", "liveLocation",
        "poll", "pollCreation", "reaction", "react", "delete", "forward",
        "protocolMessage", "viewOnceMessage", "interactiveMessage",
        "orderMessage", "requestPaymentMessage", "contactMessage",
        "groupInviteMessage", "groupInvite", "listMessage", "buttonsMessage",
        "templateMessage", "edit", "product", "productMessage",
        "interactive", "replyButtons", "template", "list", "nativeFlowResponse",
        "interactiveButtons", "buttons", "templateButtons", "sections", "cards",
        "album", "albumParentKey", "event", "pin", "ptv",
        "buttonReply", "listReply", "sharePhoneNumber", "requestPhoneNumber", "limitSharing"
    ];
    function isPlainTextOnly(msg) {
        if (!msg || typeof msg !== "object" || typeof msg.text !== "string") return false;
        return !_nonTextKeys.some((k) => msg[k] !== undefined && msg[k] !== null);
    }

    async function dispatchVariant(jid, text, quoted, options) {
        if (Buffer.isBuffer(text)) {
            return await conn.sendFile(jid, text, "file", "", quoted, false, options);
        }
        let replyVariant = 1;
        try {
            const rawJid = conn.user?.jid || conn.user?.id || conn.user?.lid || '';
            const botJid = String(rawJid).replace(/:\d+@/, '@');
            const s = (botJid && global.db?.data?.settings?.[botJid]) || global.db?.data?.settings || {};
            replyVariant = Number(s?.replyVariant || global.db?.data?.settings?.replyVariant || 1);
            if (!replyVariant || replyVariant < 1 || replyVariant > 11) replyVariant = 1;
        } catch { replyVariant = 1; }
        const botname = global.botname || "Shadow-BOT-MD";
        const channelLink = global.channel || "https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O";
        const newsletterJid = global.idcanal || global.channelRD?.id || "120363403739366547@newsletter";
        const newsletterName = global.channelRD?.name || botname;
        const getThumb = () => {
            if (global.__cachedThumbBuf !== undefined) return global.__cachedThumbBuf;
            try {
                if (fs.existsSync("./lib/catalogo.jpg")) return (global.__cachedThumbBuf = fs.readFileSync("./lib/catalogo.jpg"));
                if (fs.existsSync("./imgs.jpg")) return (global.__cachedThumbBuf = fs.readFileSync("./imgs.jpg"));
            } catch { }
            return (global.__cachedThumbBuf = null);
        };
        const getDocBuffer = () => {
            if (global.__cachedDocBuf !== undefined) return global.__cachedDocBuf;
            try {
                if (fs.existsSync("./package.json")) return (global.__cachedDocBuf = fs.readFileSync("./package.json"));
            } catch { }
            return (global.__cachedDocBuf = Buffer.from("Shadow-BOT-MD"));
        };
        try {
            if (isTranslationActive() && typeof text === 'string') {
                try {
                    text = await translateOutgoing(text, getBotLang());
                } catch (e) {
                    console.error("[i18n] fallo traduciendo texto en dispatchVariant:", e?.message || e);
                }
            }
            if (replyVariant === 1) {
                const contextInfo = {
                    ...(global.rcanal?.contextInfo || {}),
                    ...(options?.contextInfo || {})
                };
                const hasCtx = Object.keys(contextInfo).length > 0;
                return await _origSendMessage(jid, { ...options, text, ...(hasCtx ? { contextInfo } : {}) }, { quoted, ...options });
            } else if (replyVariant === 2) {
                const fakeContact = {
                    key: { participant: "0@s.whatsapp.net", remoteJid: "status@broadcast" },
                    message: { contactMessage: { displayName: `🎄 Shadow Garden ${botname} 🎅`, vcard: `BEGIN:VCARD\nVERSION:3.0\nN:XL;ttname,;;;\nFN:ttname\nitem1.TEL;waid=13135550002:+1 (313) 555-0002\nitem1.X-ABLabel:Ponsel\nEND:VCARD`, sendEphemeral: true } }
                };
                return await _origSendMessage(jid, { document: getDocBuffer(), mimetype: "image/png", fileName: `🎄 ${botname} 🎅`, fileLength: 99999999999999, jpegThumbnail: getThumb(), caption: text, ...options }, { quoted: fakeContact, ...options });
            } else if (replyVariant === 3) {
                const thumb = getThumb();
                if (thumb) return await _origSendMessage(jid, { image: thumb, caption: text, ...options }, { quoted, ...options });
                return await _origSendMessage(jid, { ...options, text }, { quoted, ...options });
            } else if (replyVariant === 4) {
                return await _origSendMessage(jid, { text: `${channelLink}\n\n${text}`, contextInfo: { mentionedJid: options?.mentions || [], isForwarded: true, forwardingScore: 9, forwardedNewsletterMessageInfo: { newsletterJid, newsletterName, serverMessageId: Math.floor(Math.random() * 1000000) }, externalAdReply: { title: `🎄 ${botname} 🎅`, body: "Shadow Garden • Especial de Navidad ❄️", thumbnail: getThumb(), sourceUrl: channelLink, mediaType: 1, renderLargerThumbnail: true }, ...options?.contextInfo }, ...options }, { quoted, ...options });
            } else if (replyVariant === 5) {
                const orderMsg = generateWAMessageFromContent(jid, { orderMessage: { orderId: "FAKE-" + Date.now(), thumbnail: getThumb(), itemCount: 1, status: 1, surface: 1, message: text, orderTitle: "🎄 Regalo Navideño • Shadow Garden 🎁", sellerJid: null, token: null, totalAmount1000: "0", totalCurrencyCode: "GTQ", contextInfo: { mentionedJid: options?.mentions || [] } } }, { quoted, userJid: conn.user.id });
                return await conn.relayMessage(jid, orderMsg.message, { ...options, messageId: orderMsg.key.id, __i18nDone: true });
            } else if (replyVariant === 6) {
                return await _origSendMessage(jid, { document: getDocBuffer(), mimetype: "image/png", fileName: `🎄 ${botname} 🎅`, fileLength: 99999999999999, jpegThumbnail: getThumb(), caption: text, ...options }, { quoted, ...options });
            } else if (replyVariant === 7) {
                const msg = generateWAMessageFromContent(jid, { viewOnceMessage: { message: { messageContextInfo: {}, interactiveMessage: { header: { hasMediaAttachment: true, locationMessage: { degreesLatitude: 0, degreesLongitude: 0, name: `🎄 ${botname} 🎅`, address: "Shadow Garden • Villa Navideña ❄️", jpegThumbnail: getThumb() } }, body: { text }, contextInfo: { mentionedJid: options?.mentions || [], isForwarded: true, forwardingScore: 9, ...options?.contextInfo }, nativeFlowMessage: { buttons: [], messageVersion: 1 } } } } }, { quoted, userJid: conn.user.id });
                return await conn.relayMessage(jid, msg.message, { ...options, messageId: msg.key.id, __i18nDone: true });
            } else if (replyVariant === 8) {
                return await conn.relayMessage(jid, { interactiveMessage: { header: { title: `🎄 ${botname} 🎅` }, body: { text }, nativeFlowMessage: { buttons: [{ name: "inapp_signup", buttonParamsJson: "{}" }], messageVersion: 1 }, contextInfo: { mentionedJid: options?.mentions || [], groupMentions: [], remoteJid: jid, forwardingScore: 999, isForwarded: true } } }, { ...options, __i18nDone: true });
            } else if (replyVariant === 9) {
                return await conn.relayMessage(jid, { orderMessage: { orderId: "WXX", thumbnail: getThumb(), itemCount: 1, status: "INQUIRY", surface: "CATALOG", message: text, orderTitle: "🎄 Shadow Garden Navidad 🎅", token: "whyuxD", totalAmount1000: "0", totalCurrencyCode: "IDR", messageVersion: 1, contextInfo: { mentionedJid: options?.mentions || [] } } }, { ...options, __i18nDone: true });
            } else if (replyVariant === 10) {
                return await conn.relayMessage(jid, { requestPaymentMessage: { currencyCodeIso4217: "IDR", amount1000: "75000000", requestFrom: quoted?.sender || jid, noteMessage: { extendedTextMessage: { text, contextInfo: { mentionedJid: options?.mentions || [] } } } } }, { ...options, __i18nDone: true });
            } else if (replyVariant === 11) {
                const delay = (ms) => new Promise(r => setTimeout(r, ms));
                const chars = [...botname];
                const sentMsg = await _origSendMessage(jid, { text: "..." }, { quoted });
                const key = sentMsg.key;
                ;(async () => { try { let iteration = 0; while (iteration < 20) { let cur = ""; for (const ch of chars) { cur += ch; await _origSendMessage(jid, { text: `${channelLink}\n\n${text}`, edit: key }); await delay(2000); iteration++; if (iteration >= 20) break; } await delay(1000); } } catch (e) { console.error("V11 Animation error:", e); } })();
                return sentMsg;
            }
        } catch (e) {
            console.error("Error en reply variant, usando original:", e?.message);
        }
        return await _origSendMessage(jid, { ...options, text }, { quoted, ...options });
    }

    conn.sendMessage = async function (jid, message = {}, opts = {}) {
        try {
            if (isPlainTextOnly(message)) {
                const { text, ...msgRest } = message;
                const merged = { ...msgRest, ...opts };
                delete merged.quoted;
                return await dispatchVariant(jid, text, opts?.quoted, merged);
            }
            if (isTranslationActive() && !opts?.__i18nDone && message && typeof message === 'object') {
                try {
                    message = await translateContent(message, getBotLang());
                } catch (e) {
                    console.error("[i18n] error traduciendo sendMessage:", e?.message || e);
                }
            }

            if (message && typeof message === 'object' && message.product) {
                const prod = message.product;
                if (typeof prod === 'object') {
                    if (prod.retailerId !== undefined && typeof prod.retailerId !== 'string') {
                        prod.retailerId = String(prod.retailerId);
                    }
                    if (prod.priceAmount1000 !== undefined && typeof prod.priceAmount1000 !== 'string' && typeof prod.priceAmount1000 !== 'number') {
                        prod.priceAmount1000 = String(prod.priceAmount1000);
                    }
                    if (prod.productId !== undefined && typeof prod.productId !== 'string') {
                        prod.productId = String(prod.productId);
                    }
                    if (prod.title !== undefined && typeof prod.title !== 'string') {
                        prod.title = String(prod.title);
                    }
                }
                if (message.caption && !message.body) {
                    message.body = message.caption;
                }
                const fallbackOwner = conn.user?.jid
                    ? (conn.user.jid.split('@')[0].split(':')[0] + '@s.whatsapp.net')
                    : (global.owner?.[0]?.[0] ? `${global.owner[0][0]}@s.whatsapp.net` : '584242773183@s.whatsapp.net');
                if (!message.businessOwnerJid || message.businessOwnerJid === '0@s.whatsapp.net') {
                    message.businessOwnerJid = fallbackOwner;
                }

                const prodButtons = Array.isArray(message.interactiveButtons) && message.interactiveButtons.length > 0
                    ? normalizeLegacyNativeFlowButtons(message.interactiveButtons)
                    : (Array.isArray(message.buttons) && message.buttons.length > 0
                        ? normalizeLegacyReplyButtons(message.buttons).map((b) => ({
                            name: 'quick_reply',
                            buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id })
                        }))
                        : null);

                if (prodButtons && prodButtons.length > 0 && conn.waUploadToServer) {
                    try {
                        const imgSrc = (prod.productImage && typeof prod.productImage === 'object' && prod.productImage.url)
                            ? { image: { url: prod.productImage.url } }
                            : (prod.productImage ? { image: prod.productImage } : (message.image ? { image: message.image } : null));

                        let imageMsg = null;
                        if (imgSrc) {
                            const media = await prepareWAMessageMedia(imgSrc, { upload: conn.waUploadToServer });
                            imageMsg = media?.imageMessage;
                        }

                        const bodyText = message.body || message.caption || message.text || '';
                        const footerText = message.footer || '';
                        const ownerJid = message.businessOwnerJid || fallbackOwner;

                        const interactiveMessage = proto.Message.InteractiveMessage.create({
                            body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
                            footer: proto.Message.InteractiveMessage.Footer.create({ text: footerText }),
                            header: proto.Message.InteractiveMessage.Header.create({
                                title: String(prod.title || ''),
                                hasMediaAttachment: !!imageMsg,
                                productMessage: proto.Message.ProductMessage.create({
                                    product: proto.Message.ProductMessage.ProductSnapshot.create({
                                        productImage: imageMsg,
                                        productId: String(prod.productId || 'prod-001'),
                                        title: String(prod.title || ''),
                                        description: String(prod.description || ''),
                                        currencyCode: String(prod.currencyCode || 'USD'),
                                        priceAmount1000: String(prod.priceAmount1000 ?? '0'),
                                        retailerId: String(prod.retailerId ?? '1677'),
                                        url: String(prod.url || ''),
                                        productImageCount: Number(prod.productImageCount || 1)
                                    }),
                                    businessOwnerJid: ownerJid
                                })
                            }),
                            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                                buttons: prodButtons,
                                messageVersion: 1
                            }),
                            contextInfo: {
                                mentionedJid: message.mentions || opts?.mentions || [],
                                ...(message.contextInfo || {})
                            }
                        });

                        const userJid = conn.user?.jid || conn.user?.id || ownerJid;
                        const fullMsg = generateWAMessageFromContent(jid, {
                            viewOnceMessage: {
                                message: {
                                    messageContextInfo: {
                                        deviceListMetadata: {},
                                        deviceListMetadataVersion: 2
                                    },
                                    interactiveMessage
                                }
                            }
                        }, {
                            userJid,
                            quoted: opts?.quoted
                        });

                        const relayFn = conn.relayMessage || _origRelayMessage;
                        if (relayFn) {
                            await relayFn(jid, fullMsg.message, { messageId: fullMsg.key.id, __i18nDone: true });
                            return fullMsg;
                        }
                    } catch (eInteractive) {
                        console.error("[simple.js] Error construyendo interactiveMessage con producto, continuando con envío original:", eInteractive?.message || eInteractive);
                    }
                } else {
                    const cleanProductMsg = {
                        product: prod,
                        businessOwnerJid: message.businessOwnerJid,
                        ...(message.body ? { body: message.body } : {}),
                        ...(message.footer ? { footer: message.footer } : {}),
                        ...(message.catalog ? { catalog: message.catalog } : {}),
                        ...(message.mentions ? { mentions: message.mentions } : {}),
                        ...(message.contextInfo ? { contextInfo: message.contextInfo } : {})
                    };
                    return await _origSendMessage(jid, cleanProductMsg, opts);
                }
            }

            if (message && typeof message === 'object' && !message.interactive && !message.replyButtons && !message.template && !message.list) {
                if (Array.isArray(message.interactiveButtons) && message.interactiveButtons.length > 0) {
                    const header = buildBugleysHeaderFromLegacy(message);
                    const nativeMsg = {
                        interactive: {
                            ...(header ? { header } : {}),
                            body: message.body ?? message.caption ?? message.text ?? '',
                            ...(message.footer !== undefined ? { footer: message.footer } : {}),
                            nativeFlow: {
                                buttons: normalizeLegacyNativeFlowButtons(message.interactiveButtons),
                                messageVersion: 1
                            }
                        },
                        ...(message.mentions ? { mentions: message.mentions } : {}),
                        ...(message.contextInfo ? { contextInfo: message.contextInfo } : {})
                    };
                    return await _origSendMessage(jid, nativeMsg, opts);
                }
                if (Array.isArray(message.buttons) && message.buttons.length > 0) {
                    const header = buildBugleysHeaderFromLegacy(message);
                    const nativeMsg = {
                        replyButtons: {
                            ...(header ? { header } : {}),
                            body: message.body ?? message.caption ?? message.text ?? '',
                            ...(message.footer !== undefined ? { footer: message.footer } : {}),
                            buttons: normalizeLegacyReplyButtons(message.buttons)
                        },
                        ...(message.mentions ? { mentions: message.mentions } : {}),
                        ...(message.contextInfo ? { contextInfo: message.contextInfo } : {})
                    };
                    return await _origSendMessage(jid, nativeMsg, opts);
                }
                if (Array.isArray(message.templateButtons) && message.templateButtons.length > 0) {
                    const header = buildBugleysHeaderFromLegacy(message);
                    const nativeMsg = {
                        template: {
                            ...(header ? { header } : {}),
                            body: message.body ?? message.caption ?? message.text ?? '',
                            ...(message.footer !== undefined ? { footer: message.footer } : {}),
                            buttons: message.templateButtons
                        },
                        ...(message.mentions ? { mentions: message.mentions } : {}),
                        ...(message.contextInfo ? { contextInfo: message.contextInfo } : {})
                    };
                    return await _origSendMessage(jid, nativeMsg, opts);
                }
                if (Array.isArray(message.sections) && message.sections.length > 0 && message.buttonText) {
                    const nativeMsg = {
                        list: {
                            ...(message.title !== undefined ? { title: message.title } : {}),
                            body: message.body ?? message.text ?? '',
                            buttonText: message.buttonText,
                            ...(message.footer !== undefined ? { footer: message.footer } : {}),
                            sections: message.sections
                        },
                        ...(message.mentions ? { mentions: message.mentions } : {}),
                        ...(message.contextInfo ? { contextInfo: message.contextInfo } : {})
                    };
                    return await _origSendMessage(jid, nativeMsg, opts);
                }
            }
        } catch (e) {
            console.error("Error en sendMessage variant, usando original:", e?.message);
        }
        return await _origSendMessage(jid, message, opts);
    };

    const _origRelayMessage = conn.relayMessage ? conn.relayMessage.bind(conn) : null;
    if (_origRelayMessage) {
        conn.relayMessage = async function (jid, message, options = {}) {
            if (isTranslationActive() && !options?.__i18nDone && message && typeof message === 'object') {
                try {
                    message = await translateContent(message, getBotLang());
                } catch (e) {
                    console.error("[i18n] error traduciendo relayMessage:", e?.message || e);
                }
            }
            ensureInteractiveMessageVersions(message);
            const relayOpts = { ...options };
            try {
                const bizNode = typeof getBizNodeForMessage === 'function' ? getBizNodeForMessage(message) : undefined;
                if (bizNode) {
                    const existingNodes = Array.isArray(relayOpts.additionalNodes) ? [...relayOpts.additionalNodes] : [];
                    if (!existingNodes.some((n) => n?.tag === 'biz')) {
                        existingNodes.push(bizNode);
                        relayOpts.additionalNodes = existingNodes;
                    }
                }
            } catch {}
            return await _origRelayMessage(jid, message, relayOpts);
        };
    }

    const sock = Object.defineProperties(conn, {
        chats: {
            value: {
                ...(options.chats || {})
            },
            writable: true,
        },
        decodeJid: {
            value(jid) {
                if (!jid || typeof jid !== "string")
                    return (!nullish(jid) && jid) || null;
                return jid.decodeJid();
            },
        },
        logger: {
            get() {
                if (this._cachedLogger) return this._cachedLogger;
                this._cachedLogger = {
                    info(...args) {
                        console.log(
                            chalk.bold.bgRgb(51, 204, 51)("INFO "),
                            `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
                            chalk.cyan(format(...args)),
                        );
                    },
                    error(...args) {
                        console.log(
                            chalk.bold.bgRgb(247, 38, 33)("ERROR "),
                            `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
                            chalk.rgb(255, 38, 0)(format(...args)),
                        );
                    },
                    warn(...args) {
                        console.log(
                            chalk.bold.bgRgb(255, 153, 0)("WARNING "),
                            `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
                            chalk.redBright(format(...args)),
                        );
                    },
                    trace(...args) {
                        console.log(
                            chalk.grey("TRACE "),
                            `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
                            chalk.white(format(...args)),
                        );
                    },
                    debug(...args) {
                        console.log(
                            chalk.bold.bgRgb(66, 167, 245)("DEBUG "),
                            `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
                            chalk.white(format(...args)),
                        );
                    },
                };
                return this._cachedLogger;
            },
            enumerable: true,
        },
        sendMichi: {
    async value(jid, text = '', buffer, title, body, url, quoted, options) {
    if (buffer) try { (type = await conn.getFile(buffer), buffer = type.data) } catch { buffer = buffer }
	let prep = generateWAMessageFromContent(jid, { extendedTextMessage: { text: text, contextInfo: { externalAdReply: { title: title, body: body, thumbnail: buffer, sourceUrl: url }, mentionedJid: await conn.parseMention(text) }}}, { quoted: quoted })
    return conn.relayMessage(jid, prep.message, { messageId: prep.key.id })
}},
        sendAdonix: {
async value(jid, medias, options = {}) {
  if (typeof jid !== "string") {
    throw new TypeError(`jid must be string, received: ${jid} (${jid?.constructor?.name})`);
  }
  for (const media of medias) {
    if (!media.type || (media.type !== "image" && media.type !== "video")) {
      throw new TypeError(`media.type must be "image" or "video", received: ${media.type} (${media.type?.constructor?.name})`);
    }
    if (!media.data || (!media.data.url && !Buffer.isBuffer(media.data))) {
      throw new TypeError(`media.data must be object with url or buffer, received: ${media.data} (${media.data?.constructor?.name})`);
    }
  }
  if (medias.length < 2) {
    throw new RangeError("Minimum 2 media");
  }
  const delay = !isNaN(options.delay) ? options.delay : 500;
  delete options.delay;
  const album = await _origSendMessage(
    jid,
    {
      album: {
        expectedImageCount: medias.filter(media => media.type === "image").length,
        expectedVideoCount: medias.filter(media => media.type === "video").length,
      }
    },
    options
  );
  for (let i = 0; i < medias.length; i++) {
    const { type, data, caption } = medias[i];
    await _origSendMessage(
      jid,
      { [type]: data, caption: caption || "", albumParentKey: album.key },
      options
    );
    await baileys.delay(delay);
  }
  return album
}},
     sendNyanCat: {
            async value(jid, text = "", buffer, title, body, url, quoted, options) {
                if (buffer) {
                    try {
                        ((type = await conn.getFile(buffer)), (buffer = type.data));
                    } catch {
                        buffer = buffer;
                    }
                }
                const prep = generateWAMessageFromContent(
                    jid, {
                        extendedTextMessage: {
                            text: text,
                            contextInfo: {
                                externalAdReply: {
                                    title: title,
                                    body: body,
                                    thumbnail: buffer,
                                    sourceUrl: url,
                                },
                                mentionedJid: await conn.parseMention(text),
                            },
                        },
                    }, {
                        quoted: quoted
                    },
                );
                return conn.relayMessage(jid, prep.message, {
                    messageId: prep.key.id
                });
            },
        },
        sendPayment: {
            async value(jid, amount, text, quoted, options) {
                conn.relayMessage(
                    jid, {
                        requestPaymentMessage: {
                            currencyCodeIso4217: "PEN",
                            amount1000: amount,
                            requestFrom: null,
                            noteMessage: {
                                extendedTextMessage: {
                                    text: text,
                                    contextInfo: {
                                        externalAdReply: {
                                            showAdAttribution: true,
                                        },
                                        mentionedJid: conn.parseMention(text),
                                    },
                                },
                            },
                        },
                    }, {},
                );
            },
        },
        getFile: {

            async value(PATH, saveToFile = false) {
                let res;
                let filename;
                const data = Buffer.isBuffer(PATH) ?
                    PATH :
                    PATH instanceof ArrayBuffer ?
                    PATH.toBuffer() :
                    /^data:.*?\/.*?;base64,/i.test(PATH) ?
                    Buffer.from(PATH.split`,` [1], "base64") :
                    /^https?:\/\//.test(PATH) ?
                    await (res = await fetch(PATH)).buffer() :
                    fs.existsSync(PATH) ?
                    ((filename = PATH), fs.readFileSync(PATH)) :
                    typeof PATH === "string" ?
                    PATH :
                    Buffer.alloc(0);
                if (!Buffer.isBuffer(data))
                    throw new TypeError("Result is not a buffer");
                const type = (await fileTypeFromBuffer(data)) || {
                    mime: "application/octet-stream",
                    ext: ".bin",
                };
                if (data && saveToFile && !filename)
                    ((filename = path.join(
                            __dirname,
                            "../tmp/" + new Date() * 1 + "." + type.ext,
                        )),
                        await fs.promises.writeFile(filename, data));
                return {
                    res,
                    filename,
                    ...type,
                    data,
                    deleteFile() {
                        return filename && fs.promises.unlink(filename);
                    },
                };
            },
            enumerable: true,
        },
        waitEvent: {

            value(eventName, is = () => true, maxTries = 25) {

                return new Promise((resolve, reject) => {
                    let tries = 0;
                    const on = (...args) => {
                        if (++tries > maxTries) reject("Max tries reached");
                        else if (is()) {
                            conn.ev.off(eventName, on);
                            resolve(...args);
                        }
                    };
                    conn.ev.on(eventName, on);
                });
            },
        },
        relayWAMessage: {
            async value(pesanfull) {
                const mekirim = await conn.relayMessage(
                    pesanfull.key.remoteJid,
                    pesanfull.message, {
                        messageId: pesanfull.key.id
                    },
                );
                conn.ev.emit("messages.upsert", {
                    messages: [pesanfull],
                    type: "append",
                });
                return mekirim;
            },
        },
        sendFile: {

            async value(
                jid,
                path,
                filename = "",
                caption = "",
                quoted,
                ptt = false,
                options = {},
            ) {
                const type = await conn.getFile(path, true);
                let {
                    res,
                    data: file,
                    filename: pathFile
                } = type;
                if ((res && res.status !== 200) || file.length <= 65536) {
                    try {
                        throw {
                            json: JSON.parse(file.toString())
                        };
                    } catch (e) {
                        if (e.json) throw e.json;
                    }
                }

                const opt = {};
                if (quoted) opt.quoted = quoted;
                if (!type) options.asDocument = true;
                let mtype = "";
                let mimetype = options.mimetype || type.mime;
                let convert;
                if (
                    /webp/.test(type.mime) ||
                    (/image/.test(type.mime) && options.asSticker)
                )
                    mtype = "sticker";
                else if (
                    /image/.test(type.mime) ||
                    (/webp/.test(type.mime) && options.asImage)
                )
                    mtype = "image";
                else if (/video/.test(type.mime)) mtype = "video";
                else if (/audio/.test(type.mime)) {
                    ((convert = await toAudio(file, type.ext)),
                        (file = convert.data),
                        (pathFile = convert.filename),
                        (mtype = "audio"),
                        (mimetype = options.mimetype || "audio/mpeg; codecs=opus"));
                } else mtype = "document";
                if (options.asDocument) mtype = "document";

                delete options.asSticker;
                delete options.asLocation;
                delete options.asVideo;
                delete options.asDocument;
                delete options.asImage;

                const message = {
                    ...options,
                    caption,
                    ptt,
                    [mtype]: {
                        url: pathFile
                    },
                    mimetype,
                    fileName: filename || pathFile.split("/").pop(),
                };

                let m;
                try {
                    m = await conn.sendMessage(jid, message, {
                        ...opt,
                        ...options
                    });
                } catch (e) {
                    console.error(e);
                    m = null;
                } finally {
                    if (!m)
                        m = await conn.sendMessage(
                            jid, {
                                ...message,
                                [mtype]: file
                            }, {
                                ...opt,
                                ...options
                            },
                        );
                    file = null;
                    return m;
                }
            },
            enumerable: true,
        },
        sendContact: {

            async value(jid, data, quoted, options) {
                if (!Array.isArray(data[0]) && typeof data[0] === "string")
                    data = [data];
                const contacts = [];
                for (let [number, name] of data) {
                    number = number.replace(/[^0-9]/g, "");
                    const njid = number + "@s.whatsapp.net";
                    const biz =
                        (await conn.getBusinessProfile(njid).catch((_) => null)) || {};
                    const vcard = `
BEGIN:VCARD
VERSION:3.0
N:;${name.replace(/\n/g, "\\n")};;;
FN:${name.replace(/\n/g, "\\n")}
TEL;type=CELL;type=VOICE;waid=${number}:${PhoneNumber("+" + number).getNumber("international")}${
            biz.description
              ? `
X-WA-BIZ-NAME:${(conn.chats[njid]?.vname || conn.getName(njid) || name).replace(/\n/, "\\n")}
X-WA-BIZ-DESCRIPTION:${biz.description.replace(/\n/g, "\\n")}
`.trim()
              : ""
          }
END:VCARD
        `.trim();
                    contacts.push({
                        vcard,
                        displayName: name
                    });
                }
                return await conn.sendMessage(
                    jid, {
                        ...options,
                        contacts: {
                            ...options,
                            displayName: (contacts.length >= 2 ?
                                `${contacts.length} kontak` :
                                contacts[0].displayName) || null,
                            contacts,
                        },
                    }, {
                        quoted,
                        ...options
                    },
                );
            },
            enumerable: true,
        },
        reply: {
            async value(jid, text = "", quoted, options) {
                const queues = conn.__sendQueues || (conn.__sendQueues = new Map());
                const key = String(jid || "");
                const prev = queues.get(key) || Promise.resolve();
                const result = prev.then(() => dispatchVariant(jid, text, quoted, options));
                const next = result.catch(() => {});
                queues.set(key, next);
                next.then(() => { if (queues.get(key) === next) queues.delete(key); });
                return result;
            },
        },

        sendButtonMessages: {
            async value(jid, messages, quoted, options) {
                messages.length > 1 ?
                    await conn.sendCarousel(jid, messages, quoted, options) :
                    await conn.sendNCarousel(jid, ...messages[0], quoted, options);
            },
        },

        sendNCarousel: {
            async value(
                jid,
                text = "",
                footer = "",
                buffer,
                buttons,
                copy,
                urls,
                list,
                quoted,
                options,
            ) {
                let img, video;
                if (buffer) {
                    if (/^https?:\/\//i.test(buffer)) {
                        try {
                            const response = await fetch(buffer);
                            const contentType = response.headers.get("content-type");
                            if (/^image\//i.test(contentType)) {
                                img = await prepareWAMessageMedia({
                                    image: {
                                        url: buffer,
                                    },
                                }, {
                                    upload: conn.waUploadToServer,
                                    ...options,
                                }, );
                            } else if (/^video\//i.test(contentType)) {
                                video = await prepareWAMessageMedia({
                                    video: {
                                        url: buffer,
                                    },
                                }, {
                                    upload: conn.waUploadToServer,
                                    ...options,
                                }, );
                            } else {
                                console.error("Incompatible MIME type:", contentType);
                            }
                        } catch (error) {
                            console.error("Failed to get MIME type:", error);
                        }
                    } else {
                        try {
                            const type = await conn.getFile(buffer);
                            if (/^image\//i.test(type.mime)) {
                                img = await prepareWAMessageMedia({
                                    image: /^https?:\/\//i.test(buffer) ?
                                        {
                                            url: buffer,
                                        } :
                                        type && type?.data,
                                }, {
                                    upload: conn.waUploadToServer,
                                    ...options,
                                }, );
                            } else if (/^video\//i.test(type.mime)) {
                                video = await prepareWAMessageMedia({
                                    video: /^https?:\/\//i.test(buffer) ?
                                        {
                                            url: buffer,
                                        } :
                                        type && type?.data,
                                }, {
                                    upload: conn.waUploadToServer,
                                    ...options,
                                }, );
                            }
                        } catch (error) {
                            console.error("Failed to get file type:", error);
                        }
                    }
                }
                const dynamicButtons = buttons.map((btn) => ({
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                        display_text: btn[0],
                        id: btn[1],
                    }),
                }));
                dynamicButtons.push(
                    copy && (typeof copy === "string" || typeof copy === "number") ?
                    {
                        name: "cta_copy",
                        buttonParamsJson: JSON.stringify({
                            display_text: "Copy",
                            copy_code: copy,
                        }),
                    } :
                    null,
                );
                urls?.forEach((url) => {
                    dynamicButtons.push({
                        name: "cta_url",
                        buttonParamsJson: JSON.stringify({
                            display_text: url[0],
                            url: url[1],
                            merchant_url: url[1],
                        }),
                    });
                });
                list?.forEach((lister) => {
                    dynamicButtons.push({
                        name: "single_select",
                        buttonParamsJson: JSON.stringify({
                            title: lister[0],
                            sections: lister[1],
                        }),
                    });
                });
                const interactiveMessage = {
                    body: {
                        text: text || "",
                    },
                    footer: {
                        text: footer || wm,
                    },
                    header: {
                        hasMediaAttachment: img?.imageMessage || video?.videoMessage ? true : false,
                        imageMessage: img?.imageMessage || null,
                        videoMessage: video?.videoMessage || null,
                    },
                    nativeFlowMessage: {
                        buttons: dynamicButtons.filter(Boolean),
                        messageParamsJson: "",
                        messageVersion: 1,
                    },
                    ...Object.assign({
                        mentions: typeof text === "string" ? conn.parseMention(text || "@0") : [],
                        contextInfo: {
                            mentionedJid: typeof text === "string" ?
                                conn.parseMention(text || "@0") :
                                [],
                        },
                    }, {
                        ...(options || {}),
                        ...(conn.temareply?.contextInfo && {
                            contextInfo: {
                                ...(options?.contextInfo || {}),
                                ...conn.temareply?.contextInfo,
                                externalAdReply: {
                                    ...(options?.contextInfo?.externalAdReply || {}),
                                    ...conn.temareply?.contextInfo?.externalAdReply,
                                },
                            },
                        }),
                    }, ),
                };
                const messageContent = proto.Message.fromObject({
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: {
                                deviceListMetadata: {},
                                deviceListMetadataVersion: 2,
                            },
                            interactiveMessage,
                        },
                    },
                });
                const msgs = await generateWAMessageFromContent(jid, messageContent, {
                    userJid: conn.user.jid,
                    quoted: quoted,
                    upload: conn.waUploadToServer,
                    ephemeralExpiration: WA_DEFAULT_EPHEMERAL,
                });
                await conn.relayMessage(jid, msgs.message, {
                    messageId: msgs.key.id,
                });
            },
        },

        sendCarousel: {
            async value(
                jid,
                text = "",
                footer = "",
                text2 = "",
                messages,
                quoted,
                options,
            ) {
                if (messages.length > 1) {
                    const cards = await Promise.all(
                        messages.map(
                            async ([
                                text = "",
                                footer = "",
                                buffer,
                                buttons,
                                copy,
                                urls,
                                list,
                            ]) => {
                                let img, video;
                                if (/^https?:\/\//i.test(buffer)) {
                                    try {
                                        const response = await fetch(buffer);
                                        const contentType = response.headers.get("content-type");
                                        if (/^image\//i.test(contentType)) {
                                            img = await prepareWAMessageMedia({
                                                image: {
                                                    url: buffer,
                                                },
                                            }, {
                                                upload: conn.waUploadToServer,
                                                ...options,
                                            }, );
                                        } else if (/^video\//i.test(contentType)) {
                                            video = await prepareWAMessageMedia({
                                                video: {
                                                    url: buffer,
                                                },
                                            }, {
                                                upload: conn.waUploadToServer,
                                                ...options,
                                            }, );
                                        } else {
                                            console.error("Incompatible MIME types:", contentType);
                                        }
                                    } catch (error) {
                                        console.error("Failed to get MIME type:", error);
                                    }
                                } else {
                                    try {
                                        const type = await conn.getFile(buffer);
                                        if (/^image\//i.test(type.mime)) {
                                            img = await prepareWAMessageMedia({
                                                image: /^https?:\/\//i.test(buffer) ?
                                                    {
                                                        url: buffer,
                                                    } :
                                                    type && type?.data,
                                            }, {
                                                upload: conn.waUploadToServer,
                                                ...options,
                                            }, );
                                        } else if (/^video\//i.test(type.mime)) {
                                            video = await prepareWAMessageMedia({
                                                video: /^https?:\/\//i.test(buffer) ?
                                                    {
                                                        url: buffer,
                                                    } :
                                                    type && type?.data,
                                            }, {
                                                upload: conn.waUploadToServer,
                                                ...options,
                                            }, );
                                        }
                                    } catch (error) {
                                        console.error("Failed to get file type:", error);
                                    }
                                }
                                const dynamicButtons = buttons.map((btn) => ({
                                    name: "quick_reply",
                                    buttonParamsJson: JSON.stringify({
                                        display_text: btn[0],
                                        id: btn[1],
                                    }),
                                }));

                                copy = Array.isArray(copy) ? copy : [copy];
                                copy.map((copy) => {
                                    dynamicButtons.push({
                                        name: "cta_copy",
                                        buttonParamsJson: JSON.stringify({
                                            display_text: "Copy",
                                            copy_code: copy[0],
                                        }),
                                    });
                                });
                                urls?.forEach((url) => {
                                    dynamicButtons.push({
                                        name: "cta_url",
                                        buttonParamsJson: JSON.stringify({
                                            display_text: url[0],
                                            url: url[1],
                                            merchant_url: url[1],
                                        }),
                                    });
                                });

                                list?.forEach((lister) => {
                                    dynamicButtons.push({
                                        name: "single_select",
                                        buttonParamsJson: JSON.stringify({
                                            title: lister[0],
                                            sections: lister[1],
                                        }),
                                    });
                                });

                                return {
                                    body: proto.Message.InteractiveMessage.Body.fromObject({
                                        text: text || "",
                                    }),
                                    footer: proto.Message.InteractiveMessage.Footer.fromObject({
                                        text: footer || wm,
                                    }),
                                    header: proto.Message.InteractiveMessage.Header.fromObject({
                                        title: text2,
                                        subtitle: text || "",
                                        hasMediaAttachment: img?.imageMessage || video?.videoMessage ? true : false,
                                        imageMessage: img?.imageMessage || null,
                                        videoMessage: video?.videoMessage || null,
                                    }),
                                    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
                                        buttons: dynamicButtons.filter(Boolean),
                                        messageParamsJson: "",
                                        messageVersion: 1,
                                    }, ),
                                    ...Object.assign({
                                        mentions: typeof text === "string" ?
                                            conn.parseMention(text || "@0") :
                                            [],
                                        contextInfo: {
                                            mentionedJid: typeof text === "string" ?
                                                conn.parseMention(text || "@0") :
                                                [],
                                        },
                                    }, {
                                        ...(options || {}),
                                        ...(conn.temareply?.contextInfo && {
                                            contextInfo: {
                                                ...(options?.contextInfo || {}),
                                                ...conn.temareply?.contextInfo,
                                                externalAdReply: {
                                                    ...(options?.contextInfo?.externalAdReply || {}),
                                                    ...conn.temareply?.contextInfo?.externalAdReply,
                                                },
                                            },
                                        }),
                                    }, ),
                                };
                            },
                        ),
                    );
                    const interactiveMessage = proto.Message.InteractiveMessage.create({
                        body: proto.Message.InteractiveMessage.Body.fromObject({
                            text: text || "",
                        }),
                        footer: proto.Message.InteractiveMessage.Footer.fromObject({
                            text: footer || wm,
                        }),
                        header: proto.Message.InteractiveMessage.Header.fromObject({
                            title: text || "",
                            subtitle: text || "",
                            hasMediaAttachment: false,
                        }),
                        carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.fromObject({
                            cards,
                            messageVersion: 1,
                        }),
                        ...Object.assign({
                            mentions: typeof text === "string" ?
                                conn.parseMention(text || "@0") :
                                [],
                            contextInfo: {
                                mentionedJid: typeof text === "string" ?
                                    conn.parseMention(text || "@0") :
                                    [],
                            },
                        }, {
                            ...(options || {}),
                            ...(conn.temareply?.contextInfo && {
                                contextInfo: {
                                    ...(options?.contextInfo || {}),
                                    ...conn.temareply?.contextInfo,
                                    externalAdReply: {
                                        ...(options?.contextInfo?.externalAdReply || {}),
                                        ...conn.temareply?.contextInfo?.externalAdReply,
                                    },
                                },
                            }),
                        }, ),
                    });
                    const messageContent = proto.Message.fromObject({
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadata: {},
                                    deviceListMetadataVersion: 2,
                                },
                                interactiveMessage,
                            },
                        },
                    });
                    const msgs = await generateWAMessageFromContent(jid, messageContent, {
                        userJid: conn.user.jid,
                        quoted: quoted,
                        upload: conn.waUploadToServer,
                        ephemeralExpiration: WA_DEFAULT_EPHEMERAL,
                    });
                    await conn.relayMessage(jid, msgs.message, {
                        messageId: msgs.key.id,
                    });
                } else {
                    await conn.sendNCarousel(jid, ...messages[0], quoted, options);
                }
            },
        },

        sendButton: {
            async value(
                jid,
                text = "",
                footer = "",
                buffer,
                buttons,
                copy,
                urls,
                quoted,
                options,
            ) {
                let img, video;

                if (/^https?:\/\//i.test(buffer)) {
                    try {

                        const response = await fetch(buffer);
                        const contentType = response.headers.get("content-type");
                        if (/^image\//i.test(contentType)) {
                            img = await prepareWAMessageMedia({
                                image: {
                                    url: buffer
                                }
                            }, {
                                upload: conn.waUploadToServer
                            }, );
                        } else if (/^video\//i.test(contentType)) {
                            video = await prepareWAMessageMedia({
                                video: {
                                    url: buffer
                                }
                            }, {
                                upload: conn.waUploadToServer
                            }, );
                        } else {
                            console.error("Tipo MIME no compatible:", contentType);
                        }
                    } catch (error) {
                        console.error("Error al obtener el tipo MIME:", error);
                    }
                } else {
                    try {
                        const type = await conn.getFile(buffer);
                        if (/^image\//i.test(type.mime)) {
                            img = await prepareWAMessageMedia({
                                image: type.data
                            }, {
                                upload: conn.waUploadToServer
                            }, );
                        } else if (/^video\//i.test(type.mime)) {
                            video = await prepareWAMessageMedia({
                                video: type.data
                            }, {
                                upload: conn.waUploadToServer
                            }, );
                        }
                    } catch (error) {
                        console.error("Error al obtener el tipo de archivo:", error);
                    }
                }

                const dynamicButtons = buttons.map((btn) => ({
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                        display_text: btn[0],
                        id: btn[1],
                    }),
                }));

                if (copy && (typeof copy === "string" || typeof copy === "number")) {

                    dynamicButtons.push({
                        name: "cta_copy",
                        buttonParamsJson: JSON.stringify({
                            display_text: "Copy",
                            copy_code: copy,
                        }),
                    });
                }

                if (urls && Array.isArray(urls)) {
                    urls.forEach((url) => {
                        dynamicButtons.push({
                            name: "cta_url",
                            buttonParamsJson: JSON.stringify({
                                display_text: url[0],
                                url: url[1],
                                merchant_url: url[1],
                            }),
                        });
                    });
                }

                const interactiveMessage = {
                    body: {
                        text: text
                    },
                    footer: {
                        text: footer
                    },
                    header: {
                        hasMediaAttachment: Boolean(img?.imageMessage || video?.videoMessage),
                        imageMessage: img ? img.imageMessage : null,
                        videoMessage: video ? video.videoMessage : null,
                    },
                    contextInfo: {
                        mentionedJid: options?.mentions || [],
                        ...(options?.contextInfo || {}),
                    },
                    nativeFlowMessage: {
                        buttons: dynamicButtons,
                        messageParamsJson: "",
                        messageVersion: 1,
                    },
                };

                let msgL = generateWAMessageFromContent(
                    jid, {
                        viewOnceMessage: {
                            message: {
                                interactiveMessage,
                            },
                        },
                    }, {
                        userJid: conn.user.jid,
                        quoted
                    },
                );

                return await conn.relayMessage(jid, msgL.message, {
                    messageId: msgL.key.id,
                    ...options,
                });
            },
        },

        sendList: {
            async value(
                jid,
                title,
                text,
                buttonText,
                listSections,
                quoted,
                options = {},
            ) {
                const sections = [...listSections];

                const message = {
                    interactiveMessage: {
                        header: {
                            title: title
                        },
                        body: {
                            text: text
                        },
                        nativeFlowMessage: {
                            buttons: [{
                                name: "single_select",
                                buttonParamsJson: JSON.stringify({
                                    title: buttonText,
                                    sections,
                                }),
                            }, ],
                            messageParamsJson: "",
                            messageVersion: 1,
                        },
                    },
                };
                const msgL = generateWAMessageFromContent(jid, {
                    viewOnceMessage: {
                        message
                    }
                }, {
                    userJid: conn.user?.jid || conn.user?.id,
                    quoted
                });
                return await conn.relayMessage(jid, msgL.message, {
                    messageId: msgL.key.id,
                    ...options
                });
            },
        },

        sendEvent: {
            async value(jid, text, des, loc, link) {
                let msg = generateWAMessageFromContent(
                    jid, {
                        messageContextInfo: {
                            messageSecret: randomBytes(32),
                        },
                        eventMessage: {
                            isCanceled: false,
                            name: text,
                            description: des,
                            location: {
                                degreesLatitude: 0,
                                degreesLongitude: 0,
                                name: loc,
                            },
                            joinLink: link,
                            startTime: "m.messageTimestamp",
                        },
                    }, {},
                );

                conn.relayMessage(jid, msg.message, {
                    messageId: msg.key.id,
                });
            },
            enumerable: true,
        },

        sendPoll: {
            async value(jid, name = "", optiPoll, options) {
                if (!Array.isArray(optiPoll[0]) && typeof optiPoll[0] === "string")
                    optiPoll = [optiPoll];
                if (!options) options = {};
                const pollMessage = {
                    name: name,
                    options: optiPoll.map((btn) => ({
                        optionName: (!nullish(btn[0]) && btn[0]) || "",
                    })),
                    selectableOptionsCount: 1,
                };
                return conn.relayMessage(
                    jid, {
                        pollCreationMessage: pollMessage
                    }, {
                        ...options
                    },
                );
            },
        },
        sendHydrated: {

            async value(
                jid,
                text = "",
                footer = "",
                buffer,
                url,
                urlText,
                call,
                callText,
                buttons,
                quoted,
                options,
            ) {
                let type;
                if (buffer) {
                    try {
                        ((type = await conn.getFile(buffer)), (buffer = type.data));
                    } catch {
                        buffer = buffer;
                    }
                }
                if (
                    buffer &&
                    !Buffer.isBuffer(buffer) &&
                    (typeof buffer === "string" || Array.isArray(buffer))
                )
                    ((options = quoted),
                        (quoted = buttons),
                        (buttons = callText),
                        (callText = call),
                        (call = urlText),
                        (urlText = url),
                        (url = buffer),
                        (buffer = null));
                if (!options) options = {};
                const templateButtons = [];
                if (url || urlText) {
                    if (!Array.isArray(url)) url = [url];
                    if (!Array.isArray(urlText)) urlText = [urlText];
                    templateButtons.push(
                        ...(url
                            .map((v, i) => [v, urlText[i]])
                            .map(([url, urlText], i) => ({
                                index: templateButtons.length + i + 1,
                                urlButton: {
                                    displayText: (!nullish(urlText) && urlText) ||
                                        (!nullish(url) && url) ||
                                        "",
                                    url: (!nullish(url) && url) ||
                                        (!nullish(urlText) && urlText) ||
                                        "",
                                },
                            })) || []),
                    );
                }
                if (call || callText) {
                    if (!Array.isArray(call)) call = [call];
                    if (!Array.isArray(callText)) callText = [callText];
                    templateButtons.push(
                        ...(call
                            .map((v, i) => [v, callText[i]])
                            .map(([call, callText], i) => ({
                                index: templateButtons.length + i + 1,
                                callButton: {
                                    displayText: (!nullish(callText) && callText) ||
                                        (!nullish(call) && call) ||
                                        "",
                                    phoneNumber: (!nullish(call) && call) ||
                                        (!nullish(callText) && callText) ||
                                        "",
                                },
                            })) || []),
                    );
                }
                if (buttons.length) {
                    if (!Array.isArray(buttons[0])) buttons = [buttons];
                    templateButtons.push(
                        ...(buttons.map(([text, id], index) => ({
                            index: templateButtons.length + index + 1,
                            quickReplyButton: {
                                displayText: (!nullish(text) && text) || (!nullish(id) && id) || "",
                                id: (!nullish(id) && id) || (!nullish(text) && text) || "",
                            },
                        })) || []),
                    );
                }
                const message = {
                    ...options,
                    [buffer ? "caption" : "text"]: text || "",
                    footer,
                    templateButtons,
                    ...(buffer ?
                        options.asLocation && /image/.test(type.mime) ?
                        {
                            location: {
                                ...options,
                                jpegThumbnail: buffer,
                            },
                        } :
                        {
                            [/video/.test(type.mime) ?
                                "video" :
                                /image/.test(type.mime) ?
                                "image" :
                                "document"
                            ]: buffer,
                        } :
                        {}),
                };
                return await conn.sendMessage(jid, message, {
                    quoted,
                    upload: conn.waUploadToServer,
                    ...options,
                });
            },
            enumerable: true,
        },
        sendHydrated2: {

            async value(
                jid,
                text = "",
                footer = "",
                buffer,
                url,
                urlText,
                url2,
                urlText2,
                buttons,
                quoted,
                options,
            ) {
                let type;
                if (buffer) {
                    try {
                        ((type = await conn.getFile(buffer)), (buffer = type.data));
                    } catch {
                        buffer = buffer;
                    }
                }
                if (
                    buffer &&
                    !Buffer.isBuffer(buffer) &&
                    (typeof buffer === "string" || Array.isArray(buffer))
                )
                    ((options = quoted),
                        (quoted = buttons),
                        (buttons = callText),
                        (callText = call),
                        (call = urlText),
                        (urlText = url),
                        (url = buffer),
                        (buffer = null));
                if (!options) options = {};
                const templateButtons = [];
                if (url || urlText) {
                    if (!Array.isArray(url)) url = [url];
                    if (!Array.isArray(urlText)) urlText = [urlText];
                    templateButtons.push(
                        ...(url
                            .map((v, i) => [v, urlText[i]])
                            .map(([url, urlText], i) => ({
                                index: templateButtons.length + i + 1,
                                urlButton: {
                                    displayText: (!nullish(urlText) && urlText) ||
                                        (!nullish(url) && url) ||
                                        "",
                                    url: (!nullish(url) && url) ||
                                        (!nullish(urlText) && urlText) ||
                                        "",
                                },
                            })) || []),
                    );
                }
                if (url2 || urlText2) {
                    if (!Array.isArray(url2)) url2 = [url2];
                    if (!Array.isArray(urlText2)) urlText2 = [urlText2];
                    templateButtons.push(
                        ...(url2
                            .map((v, i) => [v, urlText2[i]])
                            .map(([url2, urlText2], i) => ({
                                index: templateButtons.length + i + 1,
                                urlButton: {
                                    displayText: (!nullish(urlText2) && urlText2) ||
                                        (!nullish(url2) && url2) ||
                                        "",
                                    url: (!nullish(url2) && url2) ||
                                        (!nullish(urlText2) && urlText2) ||
                                        "",
                                },
                            })) || []),
                    );
                }
                if (buttons.length) {
                    if (!Array.isArray(buttons[0])) buttons = [buttons];
                    templateButtons.push(
                        ...(buttons.map(([text, id], index) => ({
                            index: templateButtons.length + index + 1,
                            quickReplyButton: {
                                displayText: (!nullish(text) && text) || (!nullish(id) && id) || "",
                                id: (!nullish(id) && id) || (!nullish(text) && text) || "",
                            },
                        })) || []),
                    );
                }
                const message = {
                    ...options,
                    [buffer ? "caption" : "text"]: text || "",
                    footer,
                    templateButtons,
                    ...(buffer ?
                        options.asLocation && /image/.test(type.mime) ?
                        {
                            location: {
                                ...options,
                                jpegThumbnail: buffer,
                            },
                        } :
                        {
                            [/video/.test(type.mime) ?
                                "video" :
                                /image/.test(type.mime) ?
                                "image" :
                                "document"
                            ]: buffer,
                        } :
                        {}),
                };
                return await conn.sendMessage(jid, message, {
                    quoted,
                    upload: conn.waUploadToServer,
                    ...options,
                });
            },
            enumerable: true,
        },
        cMod: {

            value(jid, message, text = "", sender = conn.user.jid, options = {}) {
                if (options.mentions && !Array.isArray(options.mentions))
                    options.mentions = [options.mentions];
                const copy = message.toJSON();
                delete copy.message.messageContextInfo;
                delete copy.message.senderKeyDistributionMessage;
                const mtype = Object.keys(copy.message)[0];
                const msg = copy.message;
                const content = msg[mtype];
                if (typeof content === "string") msg[mtype] = text || content;
                else if (content.caption) content.caption = text || content.caption;
                else if (content.text) content.text = text || content.text;
                if (typeof content !== "string") {
                    msg[mtype] = {
                        ...content,
                        ...options
                    };
                    msg[mtype].contextInfo = {
                        ...(content.contextInfo || {}),
                        mentionedJid: options.mentions || content.contextInfo?.mentionedJid || [],
                    };
                }
                if (copy.participant)
                    sender = copy.participant = sender || copy.participant;
                else if (copy.key.participant)
                    sender = copy.key.participant = sender || copy.key.participant;
                if (copy.key.remoteJid.includes("@s.whatsapp.net"))
                    sender = sender || copy.key.remoteJid;
                else if (copy.key.remoteJid.includes("@broadcast"))
                    sender = sender || copy.key.remoteJid;
                copy.key.remoteJid = jid;
                copy.key.fromMe = areJidsSameUser(sender, conn.user.id) || false;
                return getCurrentProto().WebMessageInfo.fromObject(copy);
            },
            enumerable: true,
        },
        copyNForward: {

            async value(jid, message, forwardingScore = true, options = {}) {
                let vtype;
                if (options.readViewOnce && message.message.viewOnceMessage?.message) {
                    vtype = Object.keys(message.message.viewOnceMessage.message)[0];
                    delete message.message.viewOnceMessage.message[vtype].viewOnce;
                    message.message = proto.Message.fromObject(
                        JSON.parse(JSON.stringify(message.message.viewOnceMessage.message)),
                    );
                    message.message[vtype].contextInfo =
                        message.message.viewOnceMessage.contextInfo;
                }
                const mtype = Object.keys(message.message)[0];
                let m = generateForwardMessageContent(message, !!forwardingScore);
                const ctype = Object.keys(m)[0];
                if (
                    forwardingScore &&
                    typeof forwardingScore === "number" &&
                    forwardingScore > 1
                )
                    m[ctype].contextInfo.forwardingScore += forwardingScore;
                m[ctype].contextInfo = {
                    ...(message.message[mtype].contextInfo || {}),
                    ...(m[ctype].contextInfo || {}),
                };
                m = generateWAMessageFromContent(jid, m, {
                    ...options,
                    userJid: conn.user.jid,
                });
                await conn.relayMessage(jid, m.message, {
                    messageId: m.key.id,
                    additionalAttributes: {
                        ...options
                    },
                });
                return m;
            },
            enumerable: true,
        },
        fakeReply: {

            value(
                jid,
                text = "",
                fakeJid = this.user.jid,
                fakeText = "",
                fakeGroupJid,
                options,
            ) {
                return conn.reply(jid, text, {
                    key: {
                        fromMe: areJidsSameUser(fakeJid, conn.user.id),
                        participant: fakeJid,
                        ...(fakeGroupJid ? {
                            remoteJid: fakeGroupJid
                        } : {}),
                    },
                    message: {
                        conversation: fakeText
                    },
                    ...options,
                });
            },
        },
        downloadM: {
            async value(m, type, saveToFile) {
                let filename;
                if (!m || !(m.url || m.directPath)) return Buffer.alloc(0);
                const stream = await downloadContentFromMessage(m, type);
                const chunks = [];
                for await (const chunk of stream) {
                    chunks.push(chunk);
                }
                const buffer = Buffer.concat(chunks);
                if (saveToFile)({
                    filename
                } = await conn.getFile(buffer, true));
                return saveToFile && fs.existsSync(filename) ? filename : buffer;
            },
            enumerable: true,
        },

        parseMention: {
      value(text = "") {
        try {
          const esNumeroValido = (numero) => {
            const len = numero.length;
            if (len < 8 || len > 13) return false;
            if (len > 10 && numero.startsWith("9")) return false;
            const codigosValidos = ["1","7","20","27","30","31","32","33","34","36","39","40","41","43","44","45","46","47","48","49","51","52","53","54","55","56","57","58","60","61","62","63","64","65","66","81","82","84","86","90","91","92","93","94","95","98","211","212","213","216","218","220","221","222","223","224","225","226","227","228","229","230","231","232","233","234","235","236","237","238","239","240","241","242","243","244","245","246","248","249","250","251","252","253","254","255","256","257","258","260","261","262","263","264","265","266","267","268","269","290","291","297","298","299","350","351","352","353","354","355","356","357","358","359","370","371","372","373","374","375","376","377","378","379","380","381","382","383","385","386","387","389","420","421","423","500","501","502","503","504","505","506","507","508","509","590","591","592","593","594","595","596","597","598","599","670","672","673","674","675","676","677","678","679","680","681","682","683","685","686","687","688","689","690","691","692","850","852","853","855","856","880","886","960","961","962","963","964","965","966","967","968","970","971","972","973","974","975","976","977","978","979","992","993","994","995","996","998"];
            return codigosValidos.some((codigo) => numero.startsWith(codigo));
          };
          return (text.match(/@(\d{5,20})/g) || []).map((m) => m.substring(1)).map((numero) => esNumeroValido(numero) ? `${numero}@s.whatsapp.net` : `${numero}@lid`, );
        } catch (error) {
          console.error("Error:", error);
          return [];
        }
      },
      enumerable: true,
    },
        getName: {

            value(jid = "", withoutContact = false) {
                try {
                    if (
                        !jid ||
                        typeof jid !== "string" ||
                        jid.includes("No SenderKeyRecord")
                    )
                        return "";
                    jid = conn.decodeJid(jid);
                    withoutContact = conn.withoutContact || withoutContact;
                    let v;
                    if (jid.endsWith("@g.us")) {
                        return new Promise(async (resolve) => {
                            try {
                                v = conn.chats[jid] || {};
                                if (!(v.name || v.subject))
                                    v = await conn?.groupMetadata(jid).catch(() => ({}));
                                resolve(
                                    v.name ||
                                    v.subject ||
                                    PhoneNumber(
                                        "+" + jid.replace("@s.whatsapp.net", ""),
                                    ).getNumber("international"),
                                );
                            } catch (e) {
                                resolve("");
                            }
                        });
                    } else {
                        v =
                            jid === "0@s.whatsapp.net" ?
                            {
                                jid,
                                vname: "WhatsApp"
                            } :
                            areJidsSameUser(jid, conn.user.id) ?
                            conn.user :
                            conn.chats[jid] || {};
                        return (
                            (withoutContact ? "" : v.name) ||
                            v.subject ||
                            v.vname ||
                            v.notify ||
                            v.verifiedName ||
                            PhoneNumber("+" + jid.replace("@s.whatsapp.net", "")).getNumber(
                                "international",
                            )
                        );
                    }
                } catch (error) {
                    return "";
                }
            },
        },
        loadMessage: {

            value(messageID) {
                return Object.entries(conn.chats)
                    .filter(([_, {
                        messages
                    }]) => typeof messages === "object")
                    .find(([_, {
                            messages
                        }]) =>
                        Object.entries(messages).find(
                            ([k, v]) => k === messageID || v.key?.id === messageID,
                        ),
                    )?.[1].messages?.[messageID];
            },
            enumerable: true,
        },
        sendGroupV4Invite: {

            async value(
                jid,
                participant,
                inviteCode,
                inviteExpiration,
                groupName = "unknown subject",
                caption = "Invitation to join my WhatsApp group",
                jpegThumbnail,
                options = {},
            ) {
                const msg = proto.Message.fromObject({
                    groupInviteMessage: proto.GroupInviteMessage.fromObject({
                        inviteCode,
                        inviteExpiration: parseInt(inviteExpiration) ||
                            +new Date(new Date() + 3 * 86400000),
                        groupJid: jid,
                        groupName: (groupName ? groupName : await conn.getName(jid)) || null,
                        jpegThumbnail: Buffer.isBuffer(jpegThumbnail) ?
                            jpegThumbnail :
                            null,
                        caption,
                    }),
                });
                const message = generateWAMessageFromContent(participant, msg, options);
                await conn.relayMessage(participant, message.message, {
                    messageId: message.key.id,
                    additionalAttributes: {
                        ...options
                    },
                });
                return message;
            },
            enumerable: true,
        },
        processMessageStubType: {

            async value(m) {
                if (!m.messageStubType) return;
                const chat = conn.decodeJid(
                    m.key.remoteJid ||
                    m.message?.senderKeyDistributionMessage?.groupId ||
                    "",
                );
                if (!chat || chat === "status@broadcast") return;
                const emitGroupUpdate = (update) => {
                    conn.ev.emit("groups.update", [{
                        id: chat,
                        ...update
                    }]);
                };
                switch (m.messageStubType) {
                    case WAMessageStubType.REVOKE:
                    case WAMessageStubType.GROUP_CHANGE_INVITE_LINK:
                        if (m.messageStubParameters?.[0]) {
                            emitGroupUpdate({
                                revoke: m.messageStubParameters[0]
                            });
                        }
                        break;
                    case WAMessageStubType.GROUP_CHANGE_ICON:
                        if (m.messageStubParameters?.[0]) {
                            emitGroupUpdate({
                                icon: m.messageStubParameters[0]
                            });
                        }
                        break;
                    default: {
                        console.log({
                            messageStubType: m.messageStubType,
                            messageStubParameters: m.messageStubParameters,
                            type: WAMessageStubType[m.messageStubType],
                        });
                        break;
                    }
                }
                const isGroup = chat.endsWith("@g.us");
                if (!isGroup) return;
                let chats = conn.chats[chat];
                if (!chats) chats = conn.chats[chat] = {
                    id: chat
                };
                chats.isChats = true;
                const metadata = await conn.groupMetadata(chat).catch((_) => null);
                if (!metadata) return;
                chats.subject = metadata.subject;
                chats.metadata = metadata;
            },
        },
        insertAllGroup: {
            async value() {
                const groups =
                    (await conn.groupFetchAllParticipating().catch((_) => null)) || {};
                for (const group in groups)
                    conn.chats[group] = {
                        ...(conn.chats[group] || {}),
                        id: group,
                        subject: groups[group].subject,
                        isChats: true,
                        metadata: groups[group],
                    };
                return conn.chats;
            },
        },
        pushMessage: {

            async value(m) {
                if (!m) return;
                if (!Array.isArray(m)) m = [m];
                for (const message of m) {
                    try {

                        if (!message) continue;
                        if (
                            message.messageStubType &&
                            message.messageStubType != WAMessageStubType.CIPHERTEXT
                        )
                            conn.processMessageStubType(message).catch(console.error);
                        const _mtype = Object.keys(message.message || {});
                        const mtype =
                            (!["senderKeyDistributionMessage", "messageContextInfo"].includes(
                                    _mtype[0],
                                ) &&
                                _mtype[0]) ||
                            (_mtype.length >= 3 &&
                                _mtype[1] !== "messageContextInfo" &&
                                _mtype[1]) ||
                            _mtype[_mtype.length - 1];
                        const chat = conn.decodeJid(
                            message.key.remoteJid ||
                            message.message?.senderKeyDistributionMessage?.groupId ||
                            "",
                        );
                        if (message.message?.[mtype]?.contextInfo?.quotedMessage) {

                            const context = message.message[mtype].contextInfo;
                            let participant = conn.decodeJid(context.participant);
                            const remoteJid = conn.decodeJid(
                                context.remoteJid || participant,
                            );

                            const quoted = message.message[mtype].contextInfo.quotedMessage;
                            if (remoteJid && remoteJid !== "status@broadcast" && quoted) {
                                let qMtype = Object.keys(quoted)[0];
                                if (qMtype == "conversation") {
                                    quoted.extendedTextMessage = {
                                        text: quoted[qMtype]
                                    };
                                    delete quoted.conversation;
                                    qMtype = "extendedTextMessage";
                                }
                                if (!quoted[qMtype].contextInfo)
                                    quoted[qMtype].contextInfo = {};
                                quoted[qMtype].contextInfo.mentionedJid =
                                    context.mentionedJid ||
                                    quoted[qMtype].contextInfo.mentionedJid || [];
                                const isGroup = remoteJid.endsWith("g.us");
                                if (isGroup && !participant) participant = remoteJid;
                                const qM = {
                                    key: {
                                        remoteJid,
                                        fromMe: areJidsSameUser(conn.user.jid, remoteJid),
                                        id: context.stanzaId,
                                        participant,
                                    },
                                    message: quoted,
                                    ...(isGroup ? {
                                        participant
                                    } : {}),
                                };
                                let qChats = conn.chats[participant];
                                if (!qChats)
                                    qChats = conn.chats[participant] = {
                                        id: participant,
                                        isChats: !isGroup,
                                    };
                                if (!qChats.messages) qChats.messages = {};
                                if (!qChats.messages[context.stanzaId] && !qM.key.fromMe)
                                    qChats.messages[context.stanzaId] = qM;
                                let qChatsMessages;
                                if (
                                    (qChatsMessages = Object.entries(qChats.messages)).length > 40
                                )
                                    qChats.messages = Object.fromEntries(
                                        qChatsMessages.slice(30, qChatsMessages.length),
                                    );
                            }
                        }
                        if (!chat || chat === "status@broadcast") continue;
                        const isGroup = chat.endsWith("@g.us");
                        let chats = conn.chats[chat];
                        if (!chats) {
                            const chatKeys = Object.keys(conn.chats);
                            if (chatKeys.length > 500) {
                                for (let k = 0; k < chatKeys.length - 400; k++) delete conn.chats[chatKeys[k]];
                            }
                            chats = conn.chats[chat] = {
                                id: chat,
                                isChats: true,
                            };
                        }
                        let metadata;
                        let sender;
                        if (isGroup) {
                            if (!chats.subject || !chats.metadata) {
                                metadata =
                                    (await conn.groupMetadata(chat).catch((_) => ({}))) || {};
                                if (!chats.subject) chats.subject = metadata.subject || "";
                                if (!chats.metadata) chats.metadata = metadata;
                            }
                            sender = conn.decodeJid(
                                (message.key?.fromMe && conn.user.id) ||
                                message.participant ||
                                message.key?.participant ||
                                chat ||
                                "",
                            );
                            if (sender !== chat) {
                                let chats = conn.chats[sender];
                                if (!chats) chats = conn.chats[sender] = {
                                    id: sender
                                };
                                if (!chats.name)
                                    chats.name = message.pushName || chats.name || "";
                            }
                        } else if (!chats.name)
                            chats.name = message.pushName || chats.name || "";
                        if (
                            ["senderKeyDistributionMessage", "messageContextInfo"].includes(
                                mtype,
                            )
                        )
                            continue;
                        chats.isChats = true;
                        if (!chats.messages) chats.messages = {};
                        const fromMe =
                            message.key.fromMe ||
                            areJidsSameUser(sender || chat, conn.user.id);
                        if (
                            !["protocolMessage"].includes(mtype) &&
                            message.messageStubType != WAMessageStubType.CIPHERTEXT &&
                            message.message
                        ) {
                            delete message.message.messageContextInfo;
                            delete message.message.senderKeyDistributionMessage;
                            chats.messages[message.key.id] = message;
                            let chatsMessages;
                            if ((chatsMessages = Object.entries(chats.messages)).length > 40)
                                chats.messages = Object.fromEntries(
                                    chatsMessages.slice(30, chatsMessages.length),
                                );
                        }
                    } catch (e) {
                        console.error(e);
                    }
                }
            },
        },
        serializeM: {

            value(m) {
                return smsg(conn, m);
            },
        },
        ...(typeof conn.chatRead !== "function" ?
            {
                chatRead: {

                    value(jid, participant = conn.user.jid, messageID) {
                        return conn.sendReadReceipt(jid, participant, [messageID]);
                    },
                    enumerable: true,
                },
            } :
            {}),
        ...(typeof conn.setStatus !== "function" ?
            {
                setStatus: {

                    value(status) {
                        return conn.query({
                            tag: "iq",
                            attrs: {
                                to: S_WHATSAPP_NET,
                                type: "set",
                                xmlns: "status",
                            },
                            content: [{
                                tag: "status",
                                attrs: {},
                                content: Buffer.from(status, "utf-8"),
                            }, ],
                        });
                    },
                    enumerable: true,
                },
            } :
            {}),
    });
    if (sock.user?.id) sock.user.jid = sock.decodeJid(sock.user.id);
    if (sock.user && !sock.user.lid && sock.authState?.creds?.me?.lid) sock.user.lid = sock.authState.creds.me.lid;
    store.bind(sock);
    return sock;
}

export function smsg(conn, m, hasParent) {
    if (!m) return m;
    const currentProto = getCurrentProto()
    const M = currentProto.WebMessageInfo || proto.WebMessageInfo

    if (M && !Object.getOwnPropertyDescriptor(M.prototype, 'text')?.get) {
        try { serialize() } catch (e) { console.error('re-serialize failed', e) }
    }
    try {
        m = M.fromObject(m);
        m.conn = conn;
        let protocolMessageKey;
        if (m.message) {
            if (m.mtype == "protocolMessage" && m.msg?.key) {
                protocolMessageKey = m.msg.key;
                if (protocolMessageKey.remoteJid === "status@broadcast") {
                    protocolMessageKey.remoteJid = m.chat || "";
                }
                if (
                    !protocolMessageKey.participant ||
                    protocolMessageKey.participant === "status_me"
                ) {
                    protocolMessageKey.participant =
                        typeof m.sender === "string" ? m.sender : "";
                }
                const decodedParticipant =
                    conn?.decodeJid?.(protocolMessageKey.participant) || "";
                protocolMessageKey.fromMe =
                    decodedParticipant === (conn?.user?.id || "");
                if (
                    !protocolMessageKey.fromMe &&
                    protocolMessageKey.remoteJid === (conn?.user?.id || "")
                ) {
                    protocolMessageKey.remoteJid =
                        typeof m.sender === "string" ? m.sender : "";
                }
            }
            if (m.quoted && !m.quoted.mediaMessage) {
                delete m.quoted.download;
            }
        }
        if (!m.mediaMessage) {
            delete m.download;
        }
        if (protocolMessageKey && m.mtype == "protocolMessage") {
            try {
                conn.ev.emit("message.delete", protocolMessageKey);
            } catch (e) {
                console.error("Error al emitir message.delete:", e);
            }
        }
        return m;
    } catch (e) {
        console.error("Error en smsg:", e);
        return m;
    }
}

export function serialize() {
    const MediaType = ["imageMessage", "videoMessage", "audioMessage", "stickerMessage", "documentMessage"];
    const safeEndsWith = (str, suffix) =>
        typeof str === "string" && str.endsWith(suffix);
    const safeDecodeJid = (jid, conn) => {
        try {
            if (!jid || typeof jid !== "string") return "";
            return conn?.decodeJid?.(jid) || jid;
        } catch (e) {
            console.error("Error en safeDecodeJid:", e);
            return "";
        }
    };
    const safeSplit = (str, separator) =>
        typeof str === "string" ? str.split(separator) : [];

    const _protoList = []
    if (!Object.getOwnPropertyDescriptor(proto.WebMessageInfo.prototype, 'text')?.get) _protoList.push(proto)
    try {
        const cur = getCurrentProto()
        if (cur && cur !== proto && cur?.WebMessageInfo?.prototype && !Object.getOwnPropertyDescriptor(cur.WebMessageInfo.prototype, 'text')?.get) _protoList.push(cur)
    } catch {}
    if (!_protoList.length) return
    for (const _P of _protoList) Object.defineProperties(_P.WebMessageInfo.prototype, {
        conn: {
            value: undefined,
            enumerable: false,
            writable: true,
        },
        id: {
            get() {
                try {
                    return this.key?.id || "";
                } catch (e) {
                    console.error("Error en id getter:", e);
                    return "";
                }
            },
            enumerable: true,
        },
        isBaileys: {
            get() {
                try {
                    const userId = this.conn?.user?.id || "";
                    const sender = this.sender || "";
                    const messageId = this.id || "";
                    const isFromBot = this?.fromMe || areJidsSameUser(userId, sender);
                    if (!isFromBot) return false;
                    const baileysStarts = ['NJX-', 'Lyru-', 'META-', 'EvoGlobalBot-', 'FizzxyTheGreat-', 'BAE5', '3EB0', 'B24E', '8SCO', 'SUKI', 'MYSTIC-'];
                    const hasKnownPrefix = baileysStarts.some(prefix => messageId.startsWith(prefix));
		            const isSukiPattern = /^SUKI[A-F0-9]+$/.test(messageId);
					const isMysticPattern = /^MYSTIC[A-F0-9]+$/.test(messageId);
                    return isMysticPattern || isSukiPattern || hasKnownPrefix || false;
                } catch (e) {
                    console.error("Error en isBaileys getter:", e);
                    return false;
                }
            },
            enumerable: true,
        },
        chat: {
            get() {
                try {
                    const senderKeyDistributionMessage =
                        this.message?.senderKeyDistributionMessage?.groupId;
                    const rawJid =
                        this.key?.remoteJid ||
                        (senderKeyDistributionMessage &&
                            senderKeyDistributionMessage !== "status@broadcast") ||
                        "";
                    return safeDecodeJid(rawJid, this.conn);
                } catch (e) {
                    console.error("Error en chat getter:", e);
                    return "";
                }
            },
            enumerable: true,
        },
        isGroup: {
            get() {
                try {
                    return safeEndsWith(this.chat, "@g.us");
                } catch (e) {
                    console.error("Error en isGroup getter:", e);
                    return false;
                }
            },
            enumerable: true,
        },
        sender: {
            get() {
                try {
                    if (this.key?.fromMe) return safeDecodeJid(this.conn?.user?.jid || this.conn?.user?.id || "", this.conn);
                    const candidates = [this.key?.participant, this.key?.participantAlt, this.participant, this.participantAlt, !this.isGroup ? this.key?.remoteJid : null, !this.isGroup ? this.key?.remoteJidAlt : null, !this.isGroup ? this.chat : null].filter(Boolean);
                    let firstLid = "";
                    for (const cand of candidates) {
                        const decoded = safeDecodeJid(cand, this.conn);
                        if (!decoded) continue;
                        if (decoded.endsWith("@s.whatsapp.net")) return decoded;
                        if (!firstLid && decoded.endsWith("@lid")) firstLid = decoded;
                    }
                    if (firstLid) {
                        const mapped = global.__shadowLidCache?.get(firstLid) || global.__shadowLidCache?.get(firstLid.toLowerCase());
                        if (mapped && mapped.endsWith("@s.whatsapp.net")) return mapped;
                        return firstLid;
                    }
                    return safeDecodeJid(candidates[0] || this.chat || this.key?.remoteJid || "", this.conn);
                } catch (e) {
                    console.error("Error en sender getter:", e);
                    return "";
                }
            },
            enumerable: true,
        },
        fromMe: {
            get() {
                try {
                    const userId = this.conn?.user?.jid || this.conn?.user?.id || "";
                    const sender = this.sender || "";
                    return this.key?.fromMe || areJidsSameUser(userId, sender) || false;
                } catch (e) {
                    console.error("Error en fromMe getter:", e);
                    return false;
                }
            },
            enumerable: true,
        },
        mtype: {
            get() {
                try {
                    if (!this.message) return "";
                    const type = Object.keys(this.message);

                    if (
                        !["senderKeyDistributionMessage", "messageContextInfo"].includes(
                            type[0],
                        )
                    ) {
                        return type[0];
                    }

                    if (type.length >= 3 && type[1] !== "messageContextInfo") {
                        return type[1];
                    }

                    return type[type.length - 1];
                } catch (e) {
                    console.error("Error en mtype getter:", e);
                    return "";
                }
            },
            enumerable: true,
        },
        msg: {
            get() {
                try {
                    if (!this.message) return null;
                    return this.message[this.mtype] || null;
                } catch (e) {
                    console.error("Error en msg getter:", e);
                    return null;
                }
            },
            enumerable: true,
        },
        mediaMessage: {
            get() {
                if (this._cachedMediaMessage !== undefined) return this._cachedMediaMessage;
                try {
                    if (!this.message) return (this._cachedMediaMessage = null);

                    const Message =
                        (this.msg?.url || this.msg?.directPath ?
                            {
                                ...this.message
                            } :
                            extractMessageContent(this.message)) || null;
                    if (!Message) return (this._cachedMediaMessage = null);

                    const mtype = Object.keys(Message)[0];
                    return (this._cachedMediaMessage = MediaType.includes(mtype) ? Message : null);
                } catch (e) {
                    console.error("Error en mediaMessage getter:", e);
                    return (this._cachedMediaMessage = null);
                }
            },
            enumerable: true,
        },
        mediaType: {
            get() {
                try {
                    const message = this.mediaMessage;
                    if (!message) return null;
                    return Object.keys(message)[0];
                } catch (e) {
                    console.error("Error en mediaType getter:", e);
                    return null;
                }
            },
            enumerable: true,
        },
        quoted: {
            get() {
                if (this._cachedQuoted !== undefined) return this._cachedQuoted;
                try {
                    const self = this;
                    const msg = self.msg;
                    const contextInfo = msg?.contextInfo;
                    const quoted = contextInfo?.quotedMessage;

                    if (!msg || !contextInfo || !quoted) return (this._cachedQuoted = null);

                    const type = Object.keys(quoted)[0];
                    const q = quoted[type];
                    const text = typeof q === "string" ? q : q?.text || "";

                    this._cachedQuoted = Object.defineProperties(
                        JSON.parse(
                            JSON.stringify(typeof q === "string" ? {
                                text: q
                            } : q || {}),
                        ), {
                            mtype: {
                                get() {
                                    return type;
                                },
                                enumerable: true,
                            },
                            mediaMessage: {
                                get() {
                                    const Message =
                                        (q?.url || q?.directPath ?
                                            {
                                                ...quoted
                                            } :
                                            extractMessageContent(quoted)) || null;
                                    if (!Message) return null;
                                    const mtype = Object.keys(Message)[0];
                                    return MediaType.includes(mtype) ? Message : null;
                                },
                                enumerable: true,
                            },
                            mediaType: {
                                get() {
                                    const message = this.mediaMessage;
                                    if (!message) return null;
                                    return Object.keys(message)[0];
                                },
                                enumerable: true,
                            },
                            id: {
                                get() {
                                    return contextInfo.stanzaId || "";
                                },
                                enumerable: true,
                            },
                            chat: {
                                get() {
                                    return contextInfo.remoteJid || self.chat || "";
                                },
                                enumerable: true,
                            },
                            isBaileys: {
                                get() {
                                    const userId = self.conn?.user?.id || "";
                                    const sender = this.sender || "";
                                    const messageId = this.id || "";
                                    const isFromBot = this?.fromMe || areJidsSameUser(userId, sender);
                                    if (!isFromBot) return false;
                                    const baileysStarts = ['NJX-', 'Lyru-', 'META-', 'EvoGlobalBot-', 'FizzxyTheGreat-', 'BAE5', '3EB0', 'B24E', '8SCO', 'SUKI', 'MYSTIC-'];
                                    const hasKnownPrefix = baileysStarts.some(prefix => messageId.startsWith(prefix));
				                    const isSukiPattern = /^SUKI[A-F0-9]+$/.test(messageId);
									const isMysticPattern = /^MYSTIC[A-F0-9]+$/.test(messageId);
                                    return isMysticPattern || isSukiPattern || hasKnownPrefix || false;
                                },
                                enumerable: true,
                            },
                            sender: {
                                get() {
                                    try {
                                        const rawParticipant = contextInfo.participant;
                                        if (!rawParticipant) {
                                            const isFromMe =
                                                this.key?.fromMe ||
                                                areJidsSameUser(this.chat, self.conn?.user?.id || "");
                                            return isFromMe ?
                                                safeDecodeJid(self.conn?.user?.id, self.conn) :
                                                this.chat;
                                        }
                                        const parsedJid = safeDecodeJid(rawParticipant, self.conn);
                                        if (parsedJid && parsedJid.includes("@lid")) {
                                            const groupChatId = this.chat?.endsWith("@g.us") ? this.chat : null;
                                            if (groupChatId) {
                                                return String.prototype.resolveLidToRealJid.call(
                                                    parsedJid,
                                                    groupChatId,
                                                    self.conn
                                                );
                                            }
                                        }

                                        return parsedJid;
                                    } catch (e) {
                                        console.error("Error en quoted sender getter:", e);
                                        return "";
                                    }
                                },
                                enumerable: true,
                            },
                            fromMe: {
                                get() {
                                    const sender = this.sender || "";
                                    const userJid = self.conn?.user?.jid || "";
                                    return areJidsSameUser(sender, userJid);
                                },
                                enumerable: true,
                            },
                            text: {
                                get() {
                                    return (
                                        text ||
                                        this.caption ||
                                        this.contentText ||
                                        this.selectedDisplayText ||
                                        ""
                                    );
                                },
                                enumerable: true,
                            },
                            mentionedJid: {
                                get() {
                                    const mentioned =
                                        q?.contextInfo?.mentionedJid ||
                                        self.getQuotedObj()?.mentionedJid || [];
                                    const groupChatId = this.chat?.endsWith("@g.us") ? this.chat : null;

                                    const processJid = (user) => {
                                        try {
                                            if (user && typeof user === "object") {
                                                user = user.lid || user.jid || user.id || "";
                                            }
                                            if (typeof user === "string" && user.includes("@lid") && groupChatId) {
                                                const resolved = String.prototype.resolveLidToRealJid.call(
                                                    user,
                                                    groupChatId,
                                                    self.conn
                                                );
                                                return resolved.then(res => typeof res === "string" ? res : user);
                                            }
                                            return Promise.resolve(user);
                                        } catch (e) {
                                            console.error("Error processing JID:", user, e);
                                            return Promise.resolve(user);
                                        }
                                    };
                                    const processed = mentioned.map(processJid);
                                    return Promise.all(processed)
                                        .then(jids => jids.filter(jid => jid && typeof jid === "string"))
                                        .catch(e => {
                                            console.error("Error in mentionedJid processing:", e);
                                            return mentioned.filter(jid => jid && typeof jid === "string");
                                        });
                                },
                                enumerable: true,
                            },
                            name: {
                                get() {
                                    const sender = this.sender;
                                    return sender ? self.conn?.getName?.(sender) : null;
                                },
                                enumerable: true,
                            },
                            vM: {
                                get() {
                                    return getCurrentProto().WebMessageInfo.fromObject({
                                        key: {
                                            fromMe: this.fromMe,
                                            remoteJid: this.chat,
                                            id: this.id,
                                        },
                                        message: quoted,
                                        ...(self.isGroup ? {
                                            participant: this.sender
                                        } : {}),
                                    });
                                },
                                enumerable: true,
                            },
                            fakeObj: {
                                get() {
                                    return this.vM;
                                },
                                enumerable: true,
                            },
                            download: {
                                value(saveToFile = false) {
                                    const mtype = this.mediaType;
                                    return self.conn?.downloadM?.(
                                        this.mediaMessage?.[mtype],
                                        mtype?.replace(/message/i, ""),
                                        saveToFile,
                                    );
                                },
                                enumerable: true,
                                configurable: true,
                            },
                            reply: {
                                value(text, chatId, options) {
                                    return self.conn?.reply?.(
                                        chatId ? chatId : this.chat,
                                        text,
                                        this.vM,
                                        options,
                                    );
                                },
                                enumerable: true,
                            },
                            copy: {
                                value() {
                                    const M = getCurrentProto().WebMessageInfo || proto.WebMessageInfo;
                                    return smsg(self.conn, M.fromObject(M.toObject(this.vM)));
                                },
                                enumerable: true,
                            },
                            forward: {
                                value(jid, force = false, options) {
                                    return self.conn?.sendMessage?.(
                                        jid, {
                                            forward: this.vM,
                                            force,
                                            ...options,
                                        }, {
                                            ...options
                                        },
                                    );
                                },
                                enumerable: true,
                            },
                            copyNForward: {
                                value(jid, forceForward = false, options) {
                                    return self.conn?.copyNForward?.(
                                        jid,
                                        this.vM,
                                        forceForward,
                                        options,
                                    );
                                },
                                enumerable: true,
                            },
                            cMod: {
                                value(jid, text = "", sender = this.sender, options = {}) {
                                    return self.conn?.cMod?.(jid, this.vM, text, sender, options);
                                },
                                enumerable: true,
                            },
                            delete: {
                                value() {
                                    return self.conn?.sendMessage?.(this.chat, {
                                        delete: this.vM.key,
                                    });
                                },
                                enumerable: true,
                            },
                        },
                    );
                    return this._cachedQuoted;
                } catch (e) {
                    console.error("Error en quoted getter:", e);
                    return (this._cachedQuoted = null);
                }
            },
            enumerable: true,
        },
        _text: {
            value: null,
            writable: true,
            enumerable: true,
        },
        text: {
            get() {
                try {
                    const msg = this.msg;
                    const text =
                        (typeof msg === "string" ? msg : msg?.text) ||
                        msg?.caption ||
                        msg?.contentText ||
                        "";
                    return typeof this._text === "string" ?
                        this._text :
                        "" ||
                        (typeof text === "string" ?
                            text :
                            text?.selectedDisplayText ||
                            text?.hydratedTemplate?.hydratedContentText ||
                            text) ||
                        "";
                } catch (e) {
                    console.error("Error en text getter:", e);
                    return "";
                }
            },
            set(str) {
                this._text = str;
            },
            enumerable: true,
        },
        mentionedJid: {
            get() {
                try {

                    const mentioned = this.msg?.contextInfo?.mentionedJid || [];
                    return Array.isArray(mentioned) ? [...mentioned] : [];
                } catch (e) {
                    console.error("Error en mentionedJid getter:", e);
                    return [];
                }
            },
            enumerable: true,
        },
        name: {
            get() {
                try {
                    if (!nullish(this.pushName) && this.pushName) return this.pushName;
                    const sender = this.sender;
                    return sender ? this.conn?.getName?.(sender) : "";
                } catch (e) {
                    console.error("Error en name getter:", e);
                    return "";
                }
            },
            enumerable: true,
        },
        download: {
            value(saveToFile = false) {
                try {
                    const mtype = this.mediaType;
                    return this.conn?.downloadM?.(
                        this.mediaMessage?.[mtype],
                        mtype?.replace(/message/i, ""),
                        saveToFile,
                    );
                } catch (e) {
                    console.error("Error en download:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
            configurable: true,
        },
        reply: {
            value(text, chatId, options) {
                try {
                    return this.conn?.reply?.(
                        chatId ? chatId : this.chat,
                        text,
                        this,
                        options,
                    );
                } catch (e) {
                    console.error("Error en reply:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
        },
        copy: {
            value() {
                try {
                    const M = getCurrentProto().WebMessageInfo || proto.WebMessageInfo;
                    return smsg(this.conn, M.fromObject(M.toObject(this)));
                } catch (e) {
                    console.error("Error en copy:", e);
                    return null;
                }
            },
            enumerable: true,
        },
        forward: {
            value(jid, force = false, options = {}) {
                try {
                    return this.conn?.sendMessage?.(
                        jid, {
                            forward: this,
                            force,
                            ...options,
                        }, {
                            ...options
                        },
                    );
                } catch (e) {
                    console.error("Error en forward:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
        },
        copyNForward: {
            value(jid, forceForward = false, options = {}) {
                try {
                    return this.conn?.copyNForward?.(jid, this, forceForward, options);
                } catch (e) {
                    console.error("Error en copyNForward:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
        },
        cMod: {
            value(jid, text = "", sender = this.sender, options = {}) {
                try {
                    return this.conn?.cMod?.(jid, this, text, sender, options);
                } catch (e) {
                    console.error("Error en cMod:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
        },
        getQuotedObj: {
            value() {
                try {
                    if (!this.quoted?.id) return null;
                    const q = getCurrentProto().WebMessageInfo.fromObject(
                        this.conn?.loadMessage?.(this.quoted.id) || this.quoted.vM || {},
                    );
                    return smsg(this.conn, q);
                } catch (e) {
                    console.error("Error en getQuotedObj:", e);
                    return null;
                }
            },
            enumerable: true,
        },
        getQuotedMessage: {
            get() {
                return this.getQuotedObj;
            },
            enumerable: true,
        },
        delete: {
            value() {
                try {
                    return this.conn?.sendMessage?.(this.chat, {
                        delete: this.key
                    });
                } catch (e) {
                    console.error("Error en delete:", e);
                    return Promise.reject(e);
                }
            },
            enumerable: true,
        },
          react: {
	      value(text) {
            return this.conn?.sendMessage(this.chat, {
            react: {
              text,
              key: this.key
            }})
          },
         enumerable: true
        }});
    }

    export function logic(check, inp, out) {
        if (inp.length !== out.length)
            throw new Error("Input and Output must have same length");
        for (const i in inp)
            if (util.isDeepStrictEqual(check, inp[i])) return out[i];
        return null;
    }

    export function protoType() {
        Buffer.prototype.toArrayBuffer = function toArrayBufferV2() {
            const ab = new ArrayBuffer(this.length);
            const view = new Uint8Array(ab);
            for (let i = 0; i < this.length; ++i) {
                view[i] = this[i];
            }
            return ab;
        };

        Buffer.prototype.toArrayBufferV2 = function toArrayBuffer() {
            return this.buffer.slice(
                this.byteOffset,
                this.byteOffset + this.byteLength,
            );
        };

        ArrayBuffer.prototype.toBuffer = function toBuffer() {
            return Buffer.from(new Uint8Array(this));
        };

        Uint8Array.prototype.getFileType =
            ArrayBuffer.prototype.getFileType =
            Buffer.prototype.getFileType =
            async function getFileType() {
                return await fileTypeFromBuffer(this);
            };

        String.prototype.isNumber = Number.prototype.isNumber = isNumber;

        String.prototype.capitalize = function capitalize() {
            return this.charAt(0).toUpperCase() + this.slice(1, this.length);
        };

        String.prototype.capitalizeV2 = function capitalizeV2() {
            const str = this.split(" ");
            return str.map((v) => v.capitalize()).join(" ");
        };

        String.prototype.resolveLidToRealJid = (function() {
            const lidCache = new Map();
            const setCache = (k, v) => {
                if (lidCache.size >= 5000 && !lidCache.has(k)) lidCache.delete(lidCache.keys().next().value);
                lidCache.set(k, v);
            };
            return async function(
                groupChatId,
                conn,
                maxRetries = 2,
                retryDelay = 2000,
            ) {
                const inputJid = this.toString();
                if (!inputJid.endsWith("@lid") || !groupChatId?.endsWith("@g.us")) {
                    return inputJid.includes("@") ? inputJid : `${inputJid}@s.whatsapp.net`;
                }
                if (lidCache.has(inputJid)) {
                    return lidCache.get(inputJid);
                }
                const lidToFind = inputJid.split("@")[0];
                for (let attempts = 0; attempts < maxRetries; attempts++) {
                    try {
                        const metadata = await conn?.groupMetadata(groupChatId);
                        if (!metadata?.participants) throw new Error("No se obtuvieron participantes");
                        for (const participant of metadata.participants) {
                            const pLid = participant?.lid?.split("@")[0];
                            if (pLid === lidToFind) {
                                const real = participant.phoneNumber || participant.jid || participant.id;
                                if (real && !real.endsWith("@lid")) {
                                    setCache(inputJid, real);
                                    return real;
                                }
                            }
                        }
                        setCache(inputJid, inputJid);
                        return inputJid;
                    } catch {
                        if (attempts + 1 >= maxRetries) {
                            setCache(inputJid, inputJid);
                            return inputJid;
                        }
                        await new Promise((resolve) => setTimeout(resolve, retryDelay));
                    }
                }
                return inputJid;
            };
        })();

        String.prototype.decodeJid = function decodeJid() {
            if (/:\d+@/gi.test(this)) {
                const decode = jidDecode(this) || {};
                return (
                    (decode.user && decode.server && decode.user + "@" + decode.server) ||
                    this
                ).trim();
            } else return this.trim();
        };

        Number.prototype.toTimeString = function toTimeString() {

            const seconds = Math.floor((this / 1000) % 60);
            const minutes = Math.floor((this / (60 * 1000)) % 60);
            const hours = Math.floor((this / (60 * 60 * 1000)) % 24);
            const days = Math.floor(this / (24 * 60 * 60 * 1000));
            return (
                (days ? `${days} day(s) ` : "") +
                (hours ? `${hours} hour(s) ` : "") +
                (minutes ? `${minutes} minute(s) ` : "") +
                (seconds ? `${seconds} second(s)` : "")
            ).trim();
        };
        Number.prototype.getRandom =
            String.prototype.getRandom =
            Array.prototype.getRandom =
            getRandom;
    }

    function isNumber() {
        const int = parseInt(this);
        return typeof int === "number" && !isNaN(int);
    }

    function getRandom() {
        if (Array.isArray(this) || this instanceof String)
            return this[Math.floor(Math.random() * this.length)];
        return Math.floor(Math.random() * this);
    }

    function nullish(args) {
        return !(args !== null && args !== undefined);
    }
