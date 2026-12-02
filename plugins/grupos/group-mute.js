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

export async function resolveTargetUser(m, text, conn) {
  let target = null;

  // 1. Mención directa (soporta Promise, Array, Set o getter de Baileys)
  let mentions = m.mentionedJid;
  if (mentions instanceof Promise) {
    try { mentions = await mentions; } catch {}
  }
  if (!Array.isArray(mentions) && m.msg?.contextInfo?.mentionedJid) {
    mentions = m.msg.contextInfo.mentionedJid;
  }
  if (Array.isArray(mentions) && mentions.length > 0) {
    target = mentions[0];
  }

  // 2. Mensaje citado (soporta Promise de resolveLidToRealJid o string)
  if (!target && m.quoted) {
    try {
      let qSender = m.quoted.sender || m.quoted.participant;
      if (qSender instanceof Promise) {
        qSender = await qSender;
      }
      if (qSender) target = qSender;
    } catch {}
  }

  // 3. Si target aún es una Promise pendiente
  if (target instanceof Promise) {
    try {
      target = await target;
    } catch {}
  }

  // 4. Si target es un objeto (Baileys v0.3.x / contact)
  if (target && typeof target === 'object') {
    target = target.jid || target.id || target.phoneNumber || target.lid || '';
  }

  // 5. Si no hay mención ni citado, verificar texto
  if (!target && typeof text === 'string' && text.trim()) {
    const raw = text.trim();
    const mentionMatch = raw.match(/@(\d{5,16})/);
    if (mentionMatch) {
      target = `${mentionMatch[1]}@s.whatsapp.net`;
    } else {
      const cleanDigits = raw.replace(/\D/g, '');
      if (cleanDigits.length >= 6) {
        target = `${cleanDigits}@s.whatsapp.net`;
      }
    }
  }

  // Normalizar a string seguro
  let user = typeof target === 'string' ? target.trim() : (target ? String(target).trim() : '');
  if (user === '[object Object]' || user === '[object Promise]') {
    user = '';
  }

  if (!user) return null;

  // Si es un LID, intentar resolverlo al JID real usando metadatos del grupo
  if (user.endsWith('@lid') && m.chat?.endsWith('@g.us')) {
    try {
      const metadata = (conn?.chats?.[m.chat]?.metadata) || await conn?.groupMetadata(m.chat).catch(() => null);
      if (metadata?.participants?.length) {
        const lidDigits = user.split('@')[0].replace(/\D/g, '');
        for (const p of metadata.participants) {
          const pLidDigits = String(p.lid || '').split('@')[0].replace(/\D/g, '');
          if (pLidDigits && pLidDigits === lidDigits && p.id && !p.id.endsWith('@lid')) {
            user = p.id;
            break;
          }
        }
      }
    } catch {}
  }

  // Asegurar formato @s.whatsapp.net si solo son números
  if (!user.includes('@')) {
    const cleanDigits = user.replace(/\D/g, '');
    if (cleanDigits.length >= 6) {
      user = `${cleanDigits}@s.whatsapp.net`;
    }
  }

  return user;
}

const handler = async (m, { conn, command, text, isAdmin }) => {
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
        ? '🕯️ *Menciona al discípulo que deseas silenciar en las sombras*'
        : '🕯️ *Menciona al discípulo que deseas liberar del silencio*',
      m
    );
  }

  const botJid = conn.user?.jid || conn.user?.id || '';
  const botNum = botJid.split('@')[0].split(':')[0].replace(/\D/g, '');
  const userNum = user.split('@')[0].replace(/\D/g, '');

  if (botNum && userNum === botNum) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar o liberar al bot sombrío*', m);
  }

  const isOwner = (global.owner || []).some((o) => {
    const num = String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '');
    return num && userNum === num;
  });
  if (isOwner) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar al creador del Reino*', m);
  }

  let groupMetadata = conn.chats?.[m.chat]?.metadata;
  if (!groupMetadata) {
    try {
      groupMetadata = await conn.groupMetadata(m.chat);
    } catch {}
  }
  const groupOwner = groupMetadata?.owner || (m.chat.includes('-') ? m.chat.split('-')[0] + '@s.whatsapp.net' : '');
  const groupOwnerNum = String(groupOwner || '').split('@')[0].replace(/\D/g, '');
  if (groupOwnerNum && userNum === groupOwnerNum) {
    return conn.reply(m.chat, '🚩 *No puedes silenciar al soberano del grupo*', m);
  }

  if (!global.db) global.db = { data: {} };
  if (!global.db.data) global.db.data = {};
  if (!global.db.data.users) global.db.data.users = {};
  if (!global.db.data.users[user]) global.db.data.users[user] = {};
  const userData = global.db.data.users[user];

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

  if (command === 'mute') {
    if (userData.mute === true) {
      return conn.reply(m.chat, '🚩 *Este discípulo ya ha sido silenciado por las Sombras*', m);
    }
    userData.mute = true;
    return conn.reply(
      m.chat,
      '❄️ *Tus mensajes serán consumidos por la oscuridad* 🕯️',
      fkontak,
      { mentions: [user] }
    );
  }

  if (command === 'unmute') {
    if (userData.mute !== true) {
      return conn.reply(m.chat, '🚩 *Este discípulo no está bajo el silencio sombrío*', m);
    }
    if (user === m.sender) {
      return conn.reply(m.chat, '🚩 *Sólo otro administrador puede liberarte del silencio sombrío*', m);
    }

    userData.mute = false;
    return conn.reply(
      m.chat,
      '🎁 *Tus mensajes volverán a brillar bajo las luces navideñas* ✨',
      fkontak,
      { mentions: [user] }
    );
  }
};

handler.before = async function (m, { conn }) {
  if (!m.isGroup || !m.sender) return;

  const sender = m.sender;
  let userData = global.db?.data?.users?.[sender];

  if (!userData && sender.includes('@')) {
    const senderDigits = sender.split('@')[0].replace(/\D/g, '');
    if (senderDigits) {
      for (const [jid, u] of Object.entries(global.db?.data?.users || {})) {
        if (u?.mute && jid.split('@')[0].replace(/\D/g, '') === senderDigits) {
          userData = u;
          break;
        }
      }
    }
  }

  if (userData && userData.mute === true) {
    try {
      await conn.sendMessage(m.chat, { delete: m.key });
    } catch (e) {
      // Ignorar error si el bot no es admin o no puede borrar
    }
  }
};

handler.command = ['mute', 'unmute'];
handler.group = true;
handler.admin = true;

export default handler;
