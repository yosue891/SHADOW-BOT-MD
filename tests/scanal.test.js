import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

test('scanal: prompts for channel url when none provided and no global canal', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-scanal.js')
  const handler = handlerModule.default

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  const prevCanal = global.idcanal
  delete global.idcanal

  await handler(m, {
    conn: {},
    args: [],
    usedPrefix: '.',
    command: 'scanal'
  })

  global.idcanal = prevCanal

  assert.ok(replyText.includes('STICKER CON AUDIO PARA CANALES'), 'Debe solicitar el enlace del canal')
})

test('scanal: prompts when no video is quoted or provided', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-scanal.js')
  const handler = handlerModule.default

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  await handler(m, {
    conn: {},
    args: ['https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O'],
    usedPrefix: '.',
    command: 'scanal'
  })

  assert.ok(replyText.includes('No se detectó ningún video'), 'Debe advertir que no hay video')
})

test('scanal: processes video and sends sound sticker to newsletter channel', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-scanal.js')
  const handler = handlerModule.default

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  // Generate 2s test video with audio
  const testVidPath = '/tmp/test_scanal_vid.mp4'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x240:r=30',
    '-f', 'lavfi', '-i', 'sine=d=2',
    '-c:v', 'libx264', '-c:a', 'aac', '-shortest', testVidPath
  ])
  const testVidBuf = fs.readFileSync(testVidPath)

  const relayed = []
  const reactions = []

  const mockConn = {
    user: { id: '111111@s.whatsapp.net' },
    newsletterMetadata: async (type, code) => ({
      id: '120363403739366547@newsletter',
      name: 'Shadow Garden Canal Oficial'
    }),
    waUploadToServer: async (stream, opts) => ({
      mediaUrl: 'https://example.com/mock',
      directPath: '/v/mock',
      mediaKey: Buffer.alloc(32),
      fileEncSha256: Buffer.alloc(32),
      fileSha256: Buffer.alloc(32),
      fileLength: 5000
    }),
    relayMessage: async (channelId, message, opts) => {
      relayed.push({ channelId, message, opts })
      return { key: { id: 'channel_msg_123' } }
    }
  }

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    mtype: 'videoMessage',
    message: { videoMessage: { mimetype: 'video/mp4', seconds: 2 } },
    download: async () => testVidBuf,
    reply: (t) => { replyText = t },
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    args: ['https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O'],
    usedPrefix: '.',
    command: 'scanal'
  })

  assert.ok(reactions.includes('⏳'), 'Debe reaccionar con ⏳ al iniciar')
  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅ al finalizar')
  assert.equal(relayed.length, 1, 'Debe haber relevado el mensaje al canal')
  assert.equal(relayed[0].channelId, '120363403739366547@newsletter', 'El ID del canal debe coincidir')
  assert.ok(relayed[0].message?.stickerMessage?.accessibilityLabel?.includes('Shadow Bot'), 'El sticker debe incluir la descripción del bot')
  assert.ok(replyText.includes('Sticker con audio publicado en el canal'), 'Debe confirmar la publicación')

  fs.unlinkSync(testVidPath)
})

test('scanal: supports handler.run backward-compatibility signature with quoted video and raw newsletter jid', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-scanal.js')
  const { run } = handlerModule

  assert.equal(typeof run, 'function', 'handler.run debe estar definido')

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  const testVidPath = '/tmp/test_scanal_run_vid.mp4'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=320x240:r=30',
    '-f', 'lavfi', '-i', 'sine=d=1',
    '-c:v', 'libx264', '-c:a', 'aac', '-shortest', testVidPath
  ])
  const testVidBuf = fs.readFileSync(testVidPath)

  const relayed = []
  const reactions = []
  let replyText = ''

  const mockSock = {
    user: { id: '111111@s.whatsapp.net' },
    newsletterMetadata: async () => ({
      id: '120363403739366547@newsletter',
      name: 'Shadow Garden Test'
    }),
    waUploadToServer: async () => ({
      mediaUrl: 'https://example.com/mock',
      directPath: '/v/mock',
      fileSha256: Buffer.alloc(32),
      fileLength: 2000
    }),
    relayMessage: async (channelId, message, opts) => {
      relayed.push({ channelId, message, opts })
      return { key: { id: 'msg_test_run' } }
    }
  }

  const mockMsg = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'videoMessage',
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 1 } },
      download: async () => testVidBuf
    }
  }

  await run({
    sock: mockSock,
    from: '12345@s.whatsapp.net',
    msg: mockMsg,
    args: ['120363403739366547@newsletter'],
    react: async (r) => { reactions.push(r) },
    reply: (t) => { replyText = t }
  })

  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅')
  assert.equal(relayed.length, 1, 'Debe relevar el sticker')
  assert.equal(relayed[0].channelId, '120363403739366547@newsletter')

  fs.unlinkSync(testVidPath)
})

test('scanal: probeVideo fails appropriately if video has no audio track', async () => {
  const { probeVideo } = await import('../plugins/stickers/stickers-scanal.js')
  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  const noAudioVidPath = '/tmp/test_no_audio.mp4'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x120:r=15',
    '-c:v', 'libx264', '-an', noAudioVidPath
  ])

  await assert.rejects(
    async () => {
      await probeVideo(noAudioVidPath, ffmpeg)
    },
    /video no contiene audio|audio/i
  )

  fs.unlinkSync(noAudioVidPath)
})

test('scanal: addExif attaches bot sticker pack description and author to webp', async () => {
  const { addExif } = await import('../plugins/stickers/stickers-scanal.js')
  const dummyWebp = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.alloc(4),
    Buffer.from('WEBPVP8X'),
    Buffer.alloc(100)
  ])
  const result = await addExif(dummyWebp, 'Shadow Bot Oficial', 'yosue891')
  assert.ok(result.includes(Buffer.from('Shadow Bot Oficial')), 'El buffer WebP debe contener el nombre del pack')
  assert.ok(result.includes(Buffer.from('yosue891')), 'El buffer WebP debe contener el autor del bot')
})

test('scanal: supports crop argument to send square sticker to channel', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-scanal.js')
  const handler = handlerModule.default

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  // Generate 2s test video with audio (16:9 ratio 320x180 to test cropping into 1:1)
  const testVidPath = '/tmp/test_scanal_crop_vid.mp4'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x180:r=30',
    '-f', 'lavfi', '-i', 'sine=d=2',
    '-c:v', 'libx264', '-c:a', 'aac', '-shortest', testVidPath
  ])
  const testVidBuf = fs.readFileSync(testVidPath)

  const relayed = []
  const reactions = []
  let replyText = ''

  const mockConn = {
    user: { id: '111111@s.whatsapp.net' },
    newsletterMetadata: async () => ({
      id: '120363403739366547@newsletter',
      name: 'Shadow Garden Canal Oficial'
    }),
    waUploadToServer: async () => ({
      mediaUrl: 'https://example.com/mock',
      directPath: '/v/mock',
      fileSha256: Buffer.alloc(32),
      fileLength: 4000
    }),
    relayMessage: async (channelId, message, opts) => {
      relayed.push({ channelId, message, opts })
      return { key: { id: 'channel_msg_crop' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    mtype: 'videoMessage',
    message: { videoMessage: { mimetype: 'video/mp4', seconds: 2 } },
    download: async () => testVidBuf,
    reply: (t) => { replyText = t },
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    args: ['https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O', 'crop'],
    usedPrefix: '.',
    command: 'scanal'
  })

  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅ al finalizar')
  assert.equal(relayed.length, 1, 'Debe haber enviado el mensaje al canal')
  assert.ok(replyText.includes('Cuadrado (recorte 1:1)'), 'Debe confirmar el formato cuadrado (crop)')

  fs.unlinkSync(testVidPath)
})

