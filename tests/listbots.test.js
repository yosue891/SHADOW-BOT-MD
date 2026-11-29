import test from 'node:test'
import assert from 'node:assert/strict'

test('bots: replies with notice when no subbots are connected', async () => {
  const handlerModule = await import('../plugins/subbots/subs-listbots.js')
  const handler = handlerModule.default

  global.conns = []
  global.conn = { user: { id: '123456789@s.whatsapp.net' } }

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  await handler(m, {
    conn: global.conn,
    usedPrefix: '.'
  })

  assert.ok(replyText.includes('No hay sub-bots navideños activos'), 'Debe indicar que no hay subbots')
  assert.ok(replyText.includes('.code'), 'Debe sugerir .code')
})

test('bots: builds carousel with profile picture cards and sends via relayMessage like owner', async () => {
  const handlerModule = await import('../plugins/subbots/subs-listbots.js')
  const handler = handlerModule.default

  const relayedMessages = []
  const reactions = []

  const mockSubBotSock = {
    ws: { readyState: 1 },
    user: { id: '5511999999999@s.whatsapp.net', name: 'SubBot Test 1' },
    uptime: Date.now() - 3600000,
    profilePictureUrl: async () => 'https://i.pinimg.com/474x/10/59/27/1059272bfc61481d8def6cf35a75f1f3.jpg'
  }

  global.conns = [mockSubBotSock]
  global.conn = {
    user: { id: '1111111111@s.whatsapp.net', name: 'Main Bot' },
    profilePictureUrl: async () => 'https://i.pinimg.com/474x/10/59/27/1059272bfc61481d8def6cf35a75f1f3.jpg',
    waUploadToServer: async () => ({
      mediaUrl: 'https://example.com/mock',
      directPath: '/v/mock',
      mediaKey: Buffer.alloc(32),
      fileEncSha256: Buffer.alloc(32),
      fileSha256: Buffer.alloc(32),
      fileLength: 5000
    }),
    relayMessage: async (chat, message, opts) => {
      relayedMessages.push({ chat, message, opts })
      return { key: { id: 'relayed_carousel_1' } }
    }
  }

  const m = {
    key: { remoteJid: '12345@s.whatsapp.net', id: 'm_1', fromMe: false },
    message: { conversation: '.bots' },
    chat: '12345@s.whatsapp.net',
    reply: (t) => {},
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: global.conn,
    usedPrefix: '.'
  })

  assert.equal(relayedMessages.length, 1, 'Debe haber enviado 1 carrusel mediante relayMessage')

  const viewOnce = relayedMessages[0].message?.viewOnceMessage?.message
  assert.ok(viewOnce?.interactiveMessage?.carouselMessage, 'Debe ser un mensaje interactivo tipo carrusel')

  const cards = viewOnce.interactiveMessage.carouselMessage.cards
  assert.equal(cards.length, 1, 'Debe haber 1 tarjeta para el sub-bot conectado')
  assert.ok(cards[0].header?.imageMessage, 'La tarjeta debe incluir imageMessage generado para el subbot')
  assert.ok(cards[0].body?.text?.includes('SubBot Test 1'), 'El cuerpo debe tener el nombre del subbot')
  assert.ok(cards[0].nativeFlowMessage?.buttons?.length >= 2, 'Debe tener botones de acción')

  const addNodes = relayedMessages[0].opts?.additionalNodes
  assert.ok(Array.isArray(addNodes) && addNodes.length > 0, 'Debe enviar additionalNodes interactivos igual a owner')
})
