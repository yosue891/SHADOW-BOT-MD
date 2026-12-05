async function getThumb(command) {
  const url = command === 'mute'
    ? 'https://telegra.ph/file/f8324d9798fa2ed2317bc.png'
    : 'https://telegra.ph/file/aea704d0b242b8c41bf15.png';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      return Buffer.from(await res.arrayBuffer());
    }
  } catch {}
  return Buffer.alloc(0);
}

function digitsOf(jid = '') {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function normJid(jid = '') {
  if (!jid) return '';
  if (typeof jid === 'object') jid = jid.jid || jid.id || jid.phoneNumber || jid.lid || '';
  jid = String(jid || '').trim();
  if (!jid || jid === '[object Object]' || jid === '[object Promise]') return '';
  return jid.replace(/:\d+@/, '@');
}

function lidCacheGet(jid) {
  const n = normJid(jid);
  if (!n) return '';
  try {
    return global.__shadowLidCache?.get(n.toLowerCase()) || global.__shadowLidCache?.get(n) || '';
  } catch {
    return '';
  }
}

async function collectMentions(m) {
  const out = [];
  const push = (v) => {
    const j = normJid(v);
    if (j) out.push(j);
  };

  let mentions = m.mentionedJid;
  if (mentions instanceof Promise) {
    try { mentions = await mentions; } catch { mentions = null; }
  }
  if (Array.isArray(mentions)) mentions.forEach(push);

  const ctx = m.msg?.contextInfo || m.message?.extendedTextMessage?.contextInfo
    || m.message?.imageMessage?.contextInfo || m.message?.videoMessage?.contextInfo
    || {};
  if (Array.isArray(ctx.mentionedJid)) ctx.mentionedJid.forEach(push);
  if (Array.isArray(ctx.groupMentions)) {
    for (const g of ctx.groupMentions) push(g?.groupJid || g?.jid);
  }

  const text = String(m.text || m.body || '');
  for (const mm of text.matchAll(/@(\d{5,20})/g)) {
    push(`${mm[1]}@s.whatsapp.net`);
    push(`${mm[1]}@lid`);
  }

  return [...new Set(out)];
}

async function identitiesFor(jid, conn, chat) {
  const set = new Set();
  const add = (v) => {
    const n = normJid(v);
    if (n) set.add(n);
  };
  add(jid);
  const mapped = lidCacheGet(jid);
  if (mapped) add(mapped);
  const d = digitsOf(jid);
  if (d) {
    add(`${d}@s.whatsapp.net`);
    add(`${d}@lid`);
  }

  try {
    const metadata = conn?.chats?.[chat]?.metadata || await conn?.groupMetadata?.(chat).catch(() => null);
    const parts = metadata?.participants || [];
    const dJid = digitsOf(jid);
    for (const p of parts) {
      const ids = [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn].filter(Boolean).map(normJid);
      const nums = ids.map(digitsOf).filter(Boolean);
      const hit = ids.some((id) => set.has(id)) || (dJid && nums.some((n) => n === dJid || (n.length >= 8 && dJid.endsWith(n)) || (dJid.length >= 8 && n.endsWith(dJid))));
      if (hit) ids.forEach(add);
    }
  } catch {}

  return [...set];
}

function ensureUser(jid) {
  if (!global.db) global.db = { data: {} };
  if (!global.db.data) global.db.data = {};
  if (!global.db.data.users) global.db.data.users = {};
  if (!global.db.data.users[jid]) global.db.data.users[jid] = {};
  return global.db.data.users[jid];
}

function ensureChat(chat) {
  if (!global.db) global.db = { data: {} };
  if (!global.db.data) global.db.data = {};
  if (!global.db.data.chats) global.db.data.chats = {};
  if (!global.db.data.chats[chat]) global.db.data.chats[chat] = {};
  const c = global.db.data.chats[chat];
  if (!c.muted) c.muted = {};
  return c;
}

function isMutedSender(m, conn) {
  const sender = normJid(m.sender || m.participant || m.key?.participant);
  if (!sender) return false;

  const aliases = [sender, m.key?.participant, m.key?.participantAlt, m.participant].map(normJid).filter(Boolean);
  const mapped = lidCacheGet(sender);
  if (mapped) aliases.push(mapped);
  const d = digitsOf(sender);
  if (d) {
    aliases.push(`${d}@s.whatsapp.net`, `${d}@lid`);
  }

  const users = global.db?.data?.users || {};
  for (const j of aliases) {
    if (users[j]?.mute === true) return true;
  }
  if (d) {
    for (const [jid, u] of Object.entries(users)) {
      if (u?.mute === true && digitsOf(jid) === d) return true;
    }
  }

  const muted = global.db?.data?.chats?.[m.chat]?.muted || {};
  for (const j of aliases) {
    if (muted[j] === true) return true;
  }
  if (d && (muted[d] === true || muted[d.slice(-10)] === true)) return true;

  return false;
}

export async function resolveTargetUser(m, text, conn) {
  const mentions = await collectMentions(m);
  let target = mentions[0] || null;

  if (!target && m.quoted) {
    try {
      let qSender = m.quoted.sender || m.quoted.participant || m.quoted.key?.participant;
      if (qSender instanceof Promise) qSender = await qSender;
      target = normJid(qSender);
    } catch {}
  }

  if (!target && typeof text === 'string' && text.trim()) {
    const raw = text.trim();
    const mentionMatch = raw.match(/@(\d{5,20})/);
    if (mentionMatch) {
      target = `${mentionMatch[1]}@s.whatsapp.net`;
    } else {
      const cleanDigits = raw.replace(/\D/g, '');
      if (cleanDigits.length >= 6) target = `${cleanDigits}@s.whatsapp.net`;
    }
  }

  if (!target) return null;

  const ids = await identitiesFor(target, conn, m.chat);
  const pn = ids.find((j) => j.endsWith('@s.whatsapp.net'));
  return pn || ids[0] || target;
}

const handler = async (m, { conn, command, text, isAdmin, isBotAdmin }) => {
  if (!isAdmin) {
    return conn.reply(
      m.chat,
      `🎄🗡️ *SOMBRAS SIN PERMISOS SUFICIENTES*\n\n> Solo un administrador puede invocar este poder.\n🔒 Estado actual: *no admin en el Reino*`,
      m
    );
  }

  const user = await resolveTargetUser(m, text, conn);
  if (!user) {
    return conn.reply(
      m.chat,
      command === 'mute'
        ? '🕯️ *Menciona al discípulo que deseas silenciar en las sombras*\n\n> Usa @mención, responde su mensaje o escribe el número.'
        : '🕯️ *Menciona al discípulo que deseas liberar del silencio*',
      m
    );
  }

  const aliases = await identitiesFor(user, conn, m.chat);
  const botJid = conn.user?.jid || conn.user?.id || '';
  const botNum = digitsOf(botJid);
  const userNums = new Set(aliases.map(digitsOf).filter(Boolean));

  if (botNum && userNums.has(botNum)) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar o liberar al bot sombrío*', m);
  }

  const isOwner = (global.owner || []).some((o) => {
    const num = String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '');
    return num && userNums.has(num);
  });
  if (isOwner) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar al creador del Reino*', m);
  }

  let groupMetadata = conn.chats?.[m.chat]?.metadata;
  if (!groupMetadata) {
    try { groupMetadata = await conn.groupMetadata(m.chat); } catch {}
  }
  const groupOwner = groupMetadata?.owner || (m.chat.includes('-') ? m.chat.split('-')[0] + '@s.whatsapp.net' : '');
  const groupOwnerNum = digitsOf(groupOwner);
  if (groupOwnerNum && userNums.has(groupOwnerNum)) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar al soberano del grupo*', m);
  }

  const chat = ensureChat(m.chat);
  const thumbBuffer = await getThumb(command);
  const fkontak = {
    key: { participants: '0@s.whatsapp.net', fromMe: false, id: 'Halo' },
    message: {
      locationMessage: {
        name: command === 'mute' ? 'Discípulo silenciado por las Sombras 🎄' : '✨ Discípulo liberado del silencio 🎁',
        jpegThumbnail: thumbBuffer,
        vcard:
          'BEGIN:VCARD\nVERSION:3.0\nN:;Shadow;;;\nFN:Shadow\nORG:Eminence in Shadow\nTITLE:\nitem1.TEL;waid=19709001746:+1 (970) 900-1746\nitem1.X-ABLabel:Shadow\nX-WA-BIZ-DESCRIPTION:Reino de las Sombras\nX-WA-BIZ-NAME:Shadow\nEND:VCARD'
      }
    },
    participant: '0@s.whatsapp.net'
  };

  const alreadyMuted = aliases.some((j) => ensureUser(j).mute === true) || aliases.some((j) => chat.muted[j] === true);

  if (command === 'mute') {
    if (alreadyMuted) {
      return conn.reply(m.chat, '🚩 *Este discípulo ya ha sido silenciado por las Sombras*', m);
    }
    for (const j of aliases) {
      ensureUser(j).mute = true;
      chat.muted[j] = true;
      const d = digitsOf(j);
      if (d) chat.muted[d] = true;
    }
    const aviso = isBotAdmin
      ? '❄️ *Tus mensajes serán consumidos por la oscuridad* 🕯️'
      : '❄️ *Silenciado.* ⚠️ Dame admin para que pueda borrar sus mensajes.';
    return conn.reply(m.chat, aviso, fkontak, { mentions: aliases.filter((j) => j.includes('@')) });
  }

  if (command === 'unmute') {
    if (!alreadyMuted) {
      return conn.reply(m.chat, '🚩 *Este discípulo no está bajo el silencio sombrío*', m);
    }
    if (userNums.has(digitsOf(m.sender))) {
      return conn.reply(m.chat, '🚩 *Sólo otro administrador puede liberarte del silencio sombrío*', m);
    }
    for (const j of aliases) {
      ensureUser(j).mute = false;
      delete chat.muted[j];
      const d = digitsOf(j);
      if (d) delete chat.muted[d];
    }
    return conn.reply(
      m.chat,
      '🎁 *Tus mensajes volverán a brillar bajo las luces navideñas* ✨',
      fkontak,
      { mentions: aliases.filter((j) => j.includes('@')) }
    );
  }
};

handler.before = async function (m, { conn, isBotAdmin }) {
  if (!m.isGroup || !m.sender || m.fromMe) return;
  if (!isMutedSender(m, conn)) return;

  const key = m.key || {};
  const delKey = {
    remoteJid: key.remoteJid || m.chat,
    fromMe: false,
    id: key.id || m.id,
    participant: key.participant || m.sender
  };

  try {
    await conn.sendMessage(m.chat, { delete: delKey });
  } catch {
    try {
      await conn.sendMessage(m.chat, { delete: m.key });
    } catch {}
  }
};

handler.command = ['mute', 'unmute'];
handler.group = true;
handler.admin = true;
handler.botAdmin = false;

export default handler;
