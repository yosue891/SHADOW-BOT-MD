import test from 'node:test'
import assert from 'node:assert/strict'
import verHandler, { findInnerMedia, downloadMediaPayload } from '../plugins/herramientas/herras-ver.js'

test('ver: prompts when no quoted message or viewOnce exists', async () => {
  let replied = ''
  const fakeConn = {
    reply: (chat, text) => { replied = text }
  }
  const m = {
    chat: '123@s.whatsapp.net',
    quoted: null
  }

  await verHandler(m, { conn: fakeConn, usedPrefix: '.' })
  assert.ok(replied.includes('Por favor, responde a un mensaje de una sola vez'), 'Debe pedir citar un viewOnce')
})

test('ver: findInnerMedia extracts media from viewOnceMessage, viewOnceMessageV2 and viewOnceMessageV2Extension', () => {
  // Caso 1: viewOnceMessage clásico
  const v1 = {
    viewOnceMessage: {
      message: {
        imageMessage: {
          url: 'https://example.com/v1',
          directPath: '/v/1',
          mediaKey: Buffer.from('key1'),
          mimetype: 'image/jpeg',
          caption: 'foto 1'
        }
      }
    }
  }
  const res1 = findInnerMedia(v1)
  assert.ok(res1, 'Debe extraer media de v1')
  assert.equal(res1.type, 'image')
  assert.equal(res1.media.directPath, '/v/1')

  // Caso 2: viewOnceMessageV2 video
  const v2 = {
    message: {
      viewOnceMessageV2: {
        message: {
          videoMessage: {
            url: 'https://example.com/v2',
            directPath: '/v/2',
            mediaKey: Buffer.from('key2'),
            mimetype: 'video/mp4',
            caption: 'video secreto'
          }
        }
      }
    }
  }
  const res2 = findInnerMedia(v2)
  assert.ok(res2, 'Debe extraer media de v2')
  assert.equal(res2.type, 'video')
  assert.equal(res2.media.directPath, '/v/2')

  // Caso 3: viewOnceMessageV2Extension audio (nota de voz de una sola vez)
  const v3 = {
    viewOnceMessageV2Extension: {
      message: {
        audioMessage: {
          url: 'https://example.com/v3',
          directPath: '/v/3',
          mediaKey: Buffer.from('key3'),
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true
        }
      }
    }
  }
  const res3 = findInnerMedia(v3)
  assert.ok(res3, 'Debe extraer media de v3')
  assert.equal(res3.type, 'audio')
  assert.equal(res3.media.directPath, '/v/3')
})

test('ver: handler reveals viewOnce image and sends image to chat with caption', async () => {
  const sentMessages = []
  const reactions = []

  const fakeConn = {
    sendMessage: async (chat, payload, opts) => {
      sentMessages.push({ chat, payload, opts })
      return {}
    },
    reply: (chat, text) => {}
  }

  const dummyImageBuf = Buffer.from('fake-image-bytes')
  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'viewOnceMessage',
      message: {
        imageMessage: {
          url: 'https://example.com/img',
          directPath: '/v/t62/img',
          mediaKey: Buffer.from('fake-key'),
          mimetype: 'image/jpeg',
          caption: 'Mi foto viewOnce'
        }
      },
      download: async () => dummyImageBuf
    },
    react: async (r) => { reactions.push(r) }
  }

  await verHandler(m, { conn: fakeConn, usedPrefix: '.' })

  assert.ok(reactions.includes('✔️'), 'Debe reaccionar con ✔️ de éxito')
  assert.equal(sentMessages.length, 1, 'Debe haber enviado un mensaje')
  assert.equal(sentMessages[0].payload.image, dummyImageBuf, 'Debe contener el buffer de la imagen')
  assert.equal(sentMessages[0].payload.caption, 'Mi foto viewOnce', 'Debe conservar el caption original')
})

test('ver: handler reveals viewOnce video and sends video to chat', async () => {
  const sentMessages = []
  const reactions = []

  const fakeConn = {
    sendMessage: async (chat, payload, opts) => {
      sentMessages.push({ chat, payload, opts })
      return {}
    },
    reply: (chat, text) => {}
  }

  const dummyVidBuf = Buffer.from('fake-video-bytes')
  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'viewOnceMessageV2',
      message: {
        videoMessage: {
          url: 'https://example.com/vid',
          directPath: '/v/t62/vid',
          mediaKey: Buffer.from('fake-vid-key'),
          mimetype: 'video/mp4',
          caption: 'Video privado'
        }
      },
      download: async () => dummyVidBuf
    },
    react: async (r) => { reactions.push(r) }
  }

  await verHandler(m, { conn: fakeConn, usedPrefix: '.' })

  assert.ok(reactions.includes('✔️'), 'Debe reaccionar con ✔️ de éxito')
  assert.equal(sentMessages.length, 1, 'Debe haber enviado el video')
  assert.equal(sentMessages[0].payload.video, dummyVidBuf, 'Debe contener el buffer de video')
  assert.equal(sentMessages[0].payload.caption, 'Video privado')
})

test('ver: handler reveals viewOnce voice note (audio) and sends as ptt', async () => {
  const sentMessages = []
  const reactions = []

  const fakeConn = {
    sendMessage: async (chat, payload, opts) => {
      sentMessages.push({ chat, payload, opts })
      return {}
    },
    reply: (chat, text) => {}
  }

  const dummyAudioBuf = Buffer.from('fake-audio-bytes')
  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'viewOnceMessageV2Extension',
      message: {
        audioMessage: {
          url: 'https://example.com/aud',
          directPath: '/v/t62/aud',
          mediaKey: Buffer.from('fake-aud-key'),
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true
        }
      },
      download: async () => dummyAudioBuf
    },
    react: async (r) => { reactions.push(r) }
  }

  await verHandler(m, { conn: fakeConn, usedPrefix: '.' })

  assert.ok(reactions.includes('✔️'), 'Debe reaccionar con ✔️ de éxito')
  assert.equal(sentMessages.length, 1, 'Debe haber enviado el audio')
  assert.equal(sentMessages[0].payload.audio, dummyAudioBuf, 'Debe contener el buffer de audio')
  assert.equal(sentMessages[0].payload.ptt, true, 'Debe ser enviado como nota de voz (ptt)')
})
