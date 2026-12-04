import test from 'node:test'
import assert from 'node:assert/strict'
import ytmpHandler, { fetchDixYtdl as fetchDixYtmp } from '../plugins/descargas/dls-ytmp.js'
import playdocsHandler, { fetchDixYtdl as fetchDixPlaydocs } from '../plugins/descargas/dls-playdocs.js'

test('ytmp: fetchDixYtdl resolves audio and video downloadURL from DixHub API', async () => {
  const url = 'https://www.youtube.com/watch?v=J8U9czVT7tM'
  const audioRes = await fetchDixYtmp(url, 'mp3')
  assert.ok(audioRes && audioRes.download, 'Debe devolver download para audio mp3')
  assert.ok(!audioRes.download.includes('dixhun.one'), 'Debe corregir el dominio dixhun a dixhub')

  const docRes = await fetchDixPlaydocs(url, 'mp4')
  assert.ok(docRes && docRes.download, 'Debe devolver download para video mp4')
})

test('ytmp: ytmp3 downloads and sends audio directly with DixHub API', async () => {
  const messagesSent = []
  const reactions = []

  const fakeConn = {
    sendMessage: async (jid, content, opts) => {
      messagesSent.push({ jid, content, opts })
      return { key: { id: 'msg-ytmp3-id' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    react: async (r) => reactions.push(r),
    reply: (t) => messagesSent.push({ type: 'reply', text: t })
  }

  await ytmpHandler(m, {
    conn: fakeConn,
    text: 'https://www.youtube.com/watch?v=J8U9czVT7tM',
    command: 'ytmp3',
    usedPrefix: '.'
  })

  assert.ok(reactions.includes('✅'), 'Debe haber reaccionado con ✅ de éxito')
  const hasAudio = messagesSent.some(m => m.content && m.content.audio)
  assert.ok(hasAudio, 'Debe haber enviado archivo de audio mp3')
})

test('playdocs: ytmp3doc downloads and sends audio as document with DixHub API', async () => {
  const messagesSent = []
  const reactions = []

  const fakeConn = {
    sendMessage: async (jid, content, opts) => {
      messagesSent.push({ jid, content, opts })
      return { key: { id: 'msg-ytmp3doc-id' } }
    },
    getFile: async () => ({ data: Buffer.from('thumb') })
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    react: async (r) => reactions.push(r),
    reply: (t) => messagesSent.push({ type: 'reply', text: t })
  }

  await playdocsHandler(m, {
    conn: fakeConn,
    text: 'https://www.youtube.com/watch?v=J8U9czVT7tM',
    command: 'ytmp3doc'
  })

  assert.ok(reactions.includes('✅'), 'Debe haber reaccionado con ✅')
  const hasDoc = messagesSent.some(m => m.content && m.content.document && m.content.mimetype === 'audio/mpeg')
  assert.ok(hasDoc, 'Debe haber enviado documento de audio mp3')
})
