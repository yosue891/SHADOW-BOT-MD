import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { proto } from '@whiskeysockets/baileys'

const execFileAsync = promisify(execFile)

test('tovid: prompts when no sticker is quoted', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-tovid.js')
  const handler = handlerModule.default

  let replyText = ''
  const m = {
    chat: '12345@s.whatsapp.net',
    reply: (t) => { replyText = t },
    react: async () => {}
  }

  await handler(m, {
    conn: {},
    usedPrefix: '.',
    command: 'tovid'
  })

  assert.ok(replyText.includes('TOVID • STICKER A VIDEO'), 'Debe solicitar responder a un sticker')
})

test('tovid: isAnimatedWebp correctly identifies animated vs static webp', async () => {
  const { isAnimatedWebp } = await import('../plugins/stickers/stickers-tovid.js')

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  const animPath = '/tmp/test_is_anim.webp'
  const staticPath = '/tmp/test_is_static.webp'

  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x160:r=10',
    '-c:v', 'libwebp', '-lossless', '0', '-loop', '0', animPath
  ])

  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x160:r=1',
    '-vframes', '1', '-c:v', 'libwebp', staticPath
  ])

  const animBuf = fs.readFileSync(animPath)
  const staticBuf = fs.readFileSync(staticPath)

  assert.equal(isAnimatedWebp(animBuf), true, 'Debe detectar WebP animado')
  assert.equal(isAnimatedWebp(staticBuf), false, 'Debe detectar WebP estático')

  fs.unlinkSync(animPath)
  fs.unlinkSync(staticPath)
})

test('tovid: extractAudioFromTag1074 decodes audioMessage from tag 1074 wrapper', async () => {
  const { extractAudioFromTag1074 } = await import('../plugins/stickers/stickers-tovid.js')

  function encodeVarint(value) {
    const bytes = []
    while (value > 127) {
      bytes.push((value & 127) | 128)
      value >>>= 7
    }
    bytes.push(value)
    return Buffer.from(bytes)
  }

  function encodeLengthDelimited(fieldNumber, data) {
    const tag = (fieldNumber << 3) | 2
    const length = encodeVarint(data.length)
    return Buffer.concat([encodeVarint(tag), length, data])
  }

  const origAudio = proto.Message.AudioMessage.create({
    url: 'https://example.com/sound_test.opus',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 7,
    ptt: true,
    directPath: '/v/sound_test'
  })
  const audioBytes = proto.Message.AudioMessage.encode(origAudio).finish()

  const stickerBytes = Buffer.from('sticker_raw_bytes')
  const stickerWithAudio = Buffer.concat([
    stickerBytes,
    encodeVarint(192),
    encodeVarint(0),
    encodeLengthDelimited(26, audioBytes)
  ])
  const innerMessage = encodeLengthDelimited(26, stickerWithAudio)
  const wrapper = encodeLengthDelimited(1, innerMessage)

  const extracted = extractAudioFromTag1074(wrapper)
  assert.ok(extracted, 'Debe haber extraído el audioMessage')
  assert.equal(extracted.url, 'https://example.com/sound_test.opus')
  assert.equal(extracted.seconds, 7)
})

test('tovid: converts animated sticker with audio into mp4 video with audio track', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-tovid.js')
  const handler = handlerModule.default

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  // Generate 2s animated webp
  const webpPath = '/tmp/test_tovid_anim.webp'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x320:r=15',
    '-c:v', 'libwebp', '-lossless', '0', '-loop', '0', webpPath
  ])
  const webpBuf = fs.readFileSync(webpPath)

  // Generate 2s opus audio
  const audioPath = '/tmp/test_tovid_audio.ogg'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'sine=d=2:f=440',
    '-c:a', 'libopus', audioPath
  ])
  const audioBuf = fs.readFileSync(audioPath)

  const sent = []
  const reactions = []

  const mockConn = {
    sendMessage: async (jid, content, opts) => {
      sent.push({ jid, content, opts })
      return { key: { id: 'sent_video_123' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'stickerMessage',
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          isAnimated: true,
          audioMessage: {
            audio: audioBuf
          }
        }
      },
      download: async () => webpBuf
    },
    reply: (t) => {},
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    usedPrefix: '.',
    command: 'tovid'
  })

  assert.ok(reactions.includes('⏳'), 'Debe reaccionar con ⏳')
  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅')
  assert.equal(sent.length, 1, 'Debe haber enviado 1 mensaje de video')
  assert.ok(Buffer.isBuffer(sent[0].content?.video), 'El contenido debe contener un buffer de video')
  assert.ok(sent[0].content.video.length > 1000, 'El video debe tener un tamaño razonable')
  assert.ok(sent[0].content.caption.includes('sticker con audio convertido en video'), 'Debe indicar que tenía audio')

  fs.unlinkSync(webpPath)
  fs.unlinkSync(audioPath)
})

test('tovid: converts animated sticker without audio into mp4 video', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-tovid.js')
  const handler = handlerModule.default

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  const webpPath = '/tmp/test_tovid_no_audio.webp'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x160:r=10',
    '-c:v', 'libwebp', '-lossless', '0', '-loop', '0', webpPath
  ])
  const webpBuf = fs.readFileSync(webpPath)

  const sent = []
  const reactions = []

  const mockConn = {
    sendMessage: async (jid, content, opts) => {
      sent.push({ jid, content, opts })
      return { key: { id: 'sent_no_audio_123' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'stickerMessage',
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          isAnimated: true
        }
      },
      download: async () => webpBuf
    },
    reply: (t) => {},
    react: async (r) => { reactions.push(r) }
  }

  await handler(m, {
    conn: mockConn,
    usedPrefix: '.',
    command: 'tovideo'
  })

  assert.ok(reactions.includes('✅'), 'Debe reaccionar con ✅')
  assert.equal(sent.length, 1, 'Debe enviar 1 video')
  assert.ok(Buffer.isBuffer(sent[0].content?.video), 'Debe contener un buffer de video')
  assert.ok(sent[0].content.caption.includes('sticker convertido en video'), 'Debe tener caption de video')

  fs.unlinkSync(webpPath)
})

test('tovid: resolves audio from global.__soundStickerCache using sticker fileSha256', async () => {
  const handlerModule = await import('../plugins/stickers/stickers-tovid.js')
  const handler = handlerModule.default

  const installer = await import('@ffmpeg-installer/ffmpeg')
  const ffmpeg = installer?.default?.path || installer?.path || 'ffmpeg'

  const webpPath = '/tmp/test_tovid_cache_anim.webp'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x160:r=10',
    '-c:v', 'libwebp', '-lossless', '0', '-loop', '0', webpPath
  ])
  const webpBuf = fs.readFileSync(webpPath)

  const audioPath = '/tmp/test_tovid_cache_audio.ogg'
  await execFileAsync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'sine=d=2:f=440',
    '-c:a', 'libopus', audioPath
  ])
  const audioBuf = fs.readFileSync(audioPath)

  const mockSha = Buffer.from('cache_test_sha256_mock_hash_32b!')
  const mockHash = mockSha.toString('base64')

  global.__soundStickerCache = global.__soundStickerCache || new Map()
  global.__soundStickerCache.set(mockHash, {
    oggBuffer: audioBuf,
    timestamp: Date.now()
  })

  const sent = []
  const mockConn = {
    sendMessage: async (jid, content, opts) => {
      sent.push({ jid, content, opts })
      return { key: { id: 'sent_cached_audio_123' } }
    }
  }

  const m = {
    chat: '12345@s.whatsapp.net',
    quoted: {
      mtype: 'stickerMessage',
      message: {
        stickerMessage: {
          fileSha256: mockSha,
          mimetype: 'image/webp',
          isAnimated: true
        }
      },
      download: async () => webpBuf
    },
    reply: (t) => {},
    react: async (r) => {}
  }

  await handler(m, {
    conn: mockConn,
    usedPrefix: '.',
    command: 'tovid'
  })

  assert.equal(sent.length, 1, 'Debe haber enviado 1 video')
  assert.ok(sent[0].content?.caption?.includes('sticker con audio convertido en video'), 'Debe haber detectado el audio desde la caché')

  global.__soundStickerCache.delete(mockHash)
  fs.unlinkSync(webpPath)
  fs.unlinkSync(audioPath)
})

test('tovid: installMessageDecodePatch populates stickerMessage.audioMessage from raw protobuf tag 1074', async () => {
  const { installMessageDecodePatch } = await import('../plugins/stickers/stickers-tovid.js')
  installMessageDecodePatch()

  const origAudio = proto.Message.AudioMessage.create({
    url: 'https://example.com/streamed_sound.ogg',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 4
  })
  const audioBytes = proto.Message.AudioMessage.encode(origAudio).finish()

  function encodeVarint(value) {
    const bytes = []
    while (value > 127) {
      bytes.push((value & 127) | 128)
      value >>>= 7
    }
    bytes.push(value)
    return Buffer.from(bytes)
  }

  function encodeLengthDelimited(fieldNumber, data) {
    const tag = (fieldNumber << 3) | 2
    const length = encodeVarint(data.length)
    return Buffer.concat([encodeVarint(tag), length, data])
  }

  const sticker = {
    url: 'https://example.com/sticker.webp',
    fileSha256: Buffer.from('decode_patch_test_sha256_mock!')
  }
  const stickerBytes = proto.Message.StickerMessage.encode(sticker).finish()

  const stickerWithAudio = Buffer.concat([
    stickerBytes,
    encodeVarint(192),
    encodeVarint(0),
    encodeLengthDelimited(26, audioBytes)
  ])
  const innerMessage = encodeLengthDelimited(26, stickerWithAudio)
  const wrapper = encodeLengthDelimited(1, innerMessage)

  const writer = proto.Message.encode({})
  writer.uint32(1074).bytes(wrapper)
  const rawBytes = writer.finish()

  const decoded = proto.Message.decode(rawBytes)
  assert.ok(decoded.stickerMessage?.audioMessage, 'Debe haber colocado audioMessage en stickerMessage')
  assert.equal(decoded.stickerMessage.audioMessage.url, 'https://example.com/streamed_sound.ogg')
})

