import test from 'node:test'
import assert from 'node:assert/strict'

test('google: prompts for query when no text provided', async () => {
  const handlerModule = await import('../plugins/herramientas/searchs-google.js')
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
    command: 'google'
  })

  assert.ok(replyText.includes('GOOGLE IMÁGENES'), 'Debe solicitar el término de búsqueda')
})

test('google: searches images from Dix gooimagen API and sends image with caption', async () => {
  const handlerModule = await import('../plugins/herramientas/searchs-google.js')
  const handler = handlerModule.default

  const sentMessages = []
  const reactions = []

  const mockConn = {
    sendMessage: async (chat, content, opts) => {
      sentMessages.push({ chat, content, opts })
      return { key: { id: 'msg_img_1' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => {},
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    text: 'Gatos',
    usedPrefix: '.',
    command: 'google'
  })

  assert.ok(reactions.includes('🔍'), 'Debe haber reaccionado con 🔍 al inicio')
  assert.ok(reactions.includes('✅'), 'Debe haber reaccionado con ✅ al finalizar')
  assert.equal(sentMessages.length, 1, 'Debe haber enviado 1 mensaje')

  const sent = sentMessages[0].content
  assert.ok(sent.image, 'El mensaje debe contener una imagen')
  assert.ok(Buffer.isBuffer(sent.image) || sent.image?.url, 'La imagen debe ser buffer o URL')
  assert.ok(sent.caption.includes('GOOGLE IMAGEN'), 'Debe incluir encabezado en caption')
  assert.ok(sent.caption.includes('Dix System'), 'Debe citar Dix System')
})
