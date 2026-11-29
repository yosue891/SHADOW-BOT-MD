import test from 'node:test'
import assert from 'node:assert/strict'

test('wikipedia: prompts for query when no text provided', async () => {
  const handlerModule = await import('../plugins/herramientas/searchs-wikipedia.js')
  const handler = handlerModule.default

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  await handler(m, {
    conn: {},
    text: '',
    usedPrefix: '.',
    command: 'wiki'
  })

  assert.ok(replyText.includes('WIKIPEDIA • BÚSQUEDA'), 'Debe solicitar el término a buscar')
})

test('wikipedia: searches and formats article from Dix Wikipedia API', async () => {
  const handlerModule = await import('../plugins/herramientas/searchs-wikipedia.js')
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
    text: 'Hola',
    usedPrefix: '.',
    command: 'wikipedia'
  })

  assert.ok(reactions.includes('📚'), 'Debe reaccionar con 📚 al inicio')
  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅ al terminar')
  assert.equal(sentMessages.length, 1, 'Debe haber enviado un mensaje')

  const msgText = sentMessages[0].content?.text
  assert.ok(msgText.includes('WIKIPEDIA'), 'Debe contener encabezado de Wikipedia')
  assert.ok(msgText.includes('Hola'), 'Debe contener el título Hola')
  assert.ok(msgText.includes('wikipedia.org/wiki/'), 'Debe incluir el enlace oficial')
  assert.ok(msgText.includes('Dix System'), 'Debe mencionar la fuente Dix System')
})

test('wikipedia: handles 404 not found gracefully', async () => {
  const handlerModule = await import('../plugins/herramientas/searchs-wikipedia.js')
  const handler = handlerModule.default

  let replyText = ''
  const reactions = []

  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: {},
    text: 'asdfqwer1234zxcv9876xyzq',
    usedPrefix: '.',
    command: 'wiki'
  })

  assert.ok(reactions.includes('❌'), 'Debe marcar ❌ cuando no encuentra el artículo')
  assert.ok(replyText.includes('No se encontró ningún artículo'), 'Debe advertir que no se encontró artículo')
})
