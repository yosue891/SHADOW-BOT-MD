import test from 'node:test'
import assert from 'node:assert/strict'
import muteHandler, { resolveTargetUser } from '../plugins/grupos/group-mute.js'

test('mute: resolveTargetUser handles Promise in mentionedJid without error', async () => {
  const m = {
    mentionedJid: Promise.resolve(['584121234567@s.whatsapp.net']),
    chat: '123456-789@g.us'
  }
  const user = await resolveTargetUser(m, '', {})
  assert.equal(user, '584121234567@s.whatsapp.net')
})

test('mute: resolveTargetUser handles Promise in quoted.sender without error', async () => {
  const m = {
    mentionedJid: [],
    quoted: {
      sender: Promise.resolve('584149876543@s.whatsapp.net')
    },
    chat: '123456-789@g.us'
  }
  const user = await resolveTargetUser(m, '', {})
  assert.equal(user, '584149876543@s.whatsapp.net')
})

test('mute: resolveTargetUser handles raw phone number in text', async () => {
  const m = {
    mentionedJid: [],
    chat: '123456-789@g.us'
  }
  const user = await resolveTargetUser(m, '584129998877', {})
  assert.equal(user, '584129998877@s.whatsapp.net')
})

test('mute: resolveTargetUser handles empty input gracefully without throwing', async () => {
  const m = {
    mentionedJid: Promise.resolve([]),
    chat: '123456-789@g.us'
  }
  const user = await resolveTargetUser(m, '', {})
  assert.equal(user, null)
})

test('mute: rejects when no user is mentioned or quoted', async () => {
  let replied = ''
  const fakeConn = {
    reply: (chat, text) => { replied = text }
  }
  const m = {
    chat: '123456-789@g.us',
    mentionedJid: Promise.resolve([]),
    quoted: null
  }

  await muteHandler(m, {
    conn: fakeConn,
    command: 'mute',
    text: '',
    isAdmin: true
  })

  assert.ok(replied.includes('Menciona al discípulo que deseas silenciar'), 'Debe pedir mencionar al discípulo')
})

test('mute: sets mute flag in db for valid mentioned user and unmute clears it', async () => {
  global.owner = [['584242773183', 'Owner', true]]
  global.db = { data: { users: {} } }

  let repliedMute = ''
  let repliedUnmute = ''
  const fakeConn = {
    user: { id: '584111111111:1@s.whatsapp.net' },
    chats: {
      '123456-789@g.us': {
        metadata: { owner: '584333333333@s.whatsapp.net' }
      }
    },
    reply: (chat, text) => {
      if (!repliedMute) repliedMute = text
      else repliedUnmute = text
    }
  }

  const targetJid = '584123456789@s.whatsapp.net'
  const m = {
    chat: '123456-789@g.us',
    sender: '584999999999@s.whatsapp.net',
    mentionedJid: Promise.resolve([targetJid]),
    quoted: null
  }

  // 1. Mute
  await muteHandler(m, {
    conn: fakeConn,
    command: 'mute',
    text: '',
    isAdmin: true
  })

  assert.equal(global.db.data.users[targetJid]?.mute, true, 'El usuario debe quedar con mute = true')
  assert.ok(repliedMute.includes('oscuridad'), 'Debe enviar confirmación de silencio')

  // 2. Unmute
  await muteHandler(m, {
    conn: fakeConn,
    command: 'unmute',
    text: '',
    isAdmin: true
  })

  assert.equal(global.db.data.users[targetJid]?.mute, false, 'El usuario debe quedar con mute = false')
  assert.ok(repliedUnmute.includes('luces navideñas'), 'Debe enviar confirmación de liberación')
})

test('mute.before: deletes incoming message if sender is muted', async () => {
  global.db = {
    data: {
      users: {
        '584123456789@s.whatsapp.net': { mute: true }
      }
    }
  }

  const deletedMessages = []
  const fakeConn = {
    sendMessage: async (chat, payload) => {
      if (payload.delete) deletedMessages.push({ chat, key: payload.delete })
      return {}
    }
  }

  const msgMuted = {
    isGroup: true,
    chat: '123456-789@g.us',
    sender: '584123456789@s.whatsapp.net',
    key: { id: 'msg-to-delete-123' }
  }

  await muteHandler.before(msgMuted, { conn: fakeConn })
  assert.equal(deletedMessages.length, 1, 'Debe haber llamado a borrar el mensaje del usuario silenciado')
  assert.equal(deletedMessages[0].key.id, 'msg-to-delete-123')

  // Usuario no silenciado no debe borrarse
  const msgNotMuted = {
    isGroup: true,
    chat: '123456-789@g.us',
    sender: '584999999999@s.whatsapp.net',
    key: { id: 'msg-keep-456' }
  }

  await muteHandler.before(msgNotMuted, { conn: fakeConn })
  assert.equal(deletedMessages.length, 1, 'No debe borrar mensajes de usuarios que no están muteados')
})

test('mute: prevents muting the bot itself, owner, or group creator', async () => {
  global.owner = [['584242773183', 'Owner', true]]
  global.db = { data: { users: {} } }

  const replies = []
  const fakeConn = {
    user: { id: '584111111111:1@s.whatsapp.net' },
    chats: {
      '123456-789@g.us': {
        metadata: { owner: '584333333333@s.whatsapp.net' }
      }
    },
    reply: (chat, text) => { replies.push(text) }
  }

  // Intentar mutear al bot
  await muteHandler({
    chat: '123456-789@g.us',
    mentionedJid: ['584111111111@s.whatsapp.net']
  }, {
    conn: fakeConn,
    command: 'mute',
    text: '',
    isAdmin: true
  })
  assert.ok(replies.some(r => r.includes('bot sombrío')), 'No debe permitir mutear al bot')

  // Intentar mutear al owner
  await muteHandler({
    chat: '123456-789@g.us',
    mentionedJid: ['584242773183@s.whatsapp.net']
  }, {
    conn: fakeConn,
    command: 'mute',
    text: '',
    isAdmin: true
  })
  assert.ok(replies.some(r => r.includes('creador del Reino')), 'No debe permitir mutear al owner')

  // Intentar mutear al creador del grupo
  await muteHandler({
    chat: '123456-789@g.us',
    mentionedJid: ['584333333333@s.whatsapp.net']
  }, {
    conn: fakeConn,
    command: 'mute',
    text: '',
    isAdmin: true
  })
  assert.ok(replies.some(r => r.includes('soberano del grupo')), 'No debe permitir mutear al group owner')
})

test('mute.before: deletes incoming message when sender is @lid mapped to muted user', async () => {
  global.db = {
    data: {
      users: {
        '584123456789@s.whatsapp.net': { mute: true }
      }
    }
  }

  const deletedMessages = []
  const fakeConn = {
    sendMessage: async (chat, payload) => {
      if (payload.delete) deletedMessages.push({ chat, key: payload.delete })
      return {}
    }
  }

  const msgMutedLid = {
    isGroup: true,
    chat: '123456-789@g.us',
    sender: '584123456789@lid',
    key: { id: 'msg-lid-delete-999' }
  }

  await muteHandler.before(msgMutedLid, { conn: fakeConn })
  assert.equal(deletedMessages.length, 1, 'Debe borrar mensaje aunque el sender sea @lid')
})

