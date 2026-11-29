import test from 'node:test'
import assert from 'node:assert/strict'

test('spotify: handler replies with instructions when no query is passed', async () => {
  const handlerModule = await import('../plugins/descargas/dls-spotify.js')
  const handler = handlerModule.default

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  await handler(m, {
    conn: {},
    command: 'spotify',
    text: '',
    usedPrefix: '.'
  })

  assert.ok(replyText.includes('Ingresa el nombre o enlace de Spotify'), 'Debe pedir el nombre o enlace')
})

test('spotify: searches and downloads via Dix Spotify API', async () => {
  const handlerModule = await import('../plugins/descargas/dls-spotify.js')
  const handler = handlerModule.default

  const sentMessages = []
  const reactions = []

  const mockConn = {
    sendMessage: async (chat, content, opts) => {
      sentMessages.push({ chat, content, opts })
      return { key: { id: 'msg_1' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => {},
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    command: 'spotify',
    text: 'En la radio a un pollito',
    usedPrefix: '.'
  })

  assert.ok(reactions.includes('🎄'), 'Debe haber reaccionado con 🎄 al inicio')
  assert.ok(reactions.includes('✅'), 'Debe haber reaccionado con ✅ al completar')
  assert.ok(sentMessages.length >= 1, 'Debe haber enviado al menos el audio')

  const audioMsg = sentMessages.find(msg => msg.content?.audio)
  assert.ok(audioMsg, 'Debe haber enviado un mensaje de audio')
  assert.ok(audioMsg.content.audio?.url || Buffer.isBuffer(audioMsg.content.audio), 'El audio debe tener url o buffer')
  assert.equal(audioMsg.content.mimetype, 'audio/mpeg', 'Mimetype debe ser audio/mpeg')
})
