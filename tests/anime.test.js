import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import animeHandler, {
  parseDescarga,
  downloadMegaNative,
  downloadMegaHybrid
} from '../plugins/anime/anime-episodios.js'

test('anime: parseDescarga extracts query and episode number correctly', () => {
  const res1 = parseDescarga('frieren 1')
  assert.equal(res1.query, 'frieren')
  assert.equal(res1.episode, 1)

  const res2 = parseDescarga('descargar sousou no frieren 12')
  assert.equal(res2.query, 'sousou no frieren')
  assert.equal(res2.episode, 12)

  assert.throws(() => {
    parseDescarga('solo el nombre')
  }, /Formato: <anime> <episodio>/)
})

test('anime: downloadMegaNative validates MEGA link regex', async () => {
  await assert.rejects(
    async () => {
      await downloadMegaNative('https://invalid.com/file')
    },
    /Enlace MEGA inválido/
  )
})

test('anime: handler prompts when no anime query is given', async () => {
  let replyText = ''
  const fakeConn = {
    sendMessage: async () => {},
    reply: (chat, text) => { replyText = text }
  }
  const m = {
    chat: '123@s.whatsapp.net',
    reply: (text) => { replyText = text }
  }

  await animeHandler(m, { conn: fakeConn, text: '', args: [] })
  assert.ok(replyText.includes('Ingresa el nombre del anime que deseas buscar'))
})

test('anime: handler warns when text contains ep:', async () => {
  let replyText = ''
  const fakeConn = {
    sendMessage: async () => {},
    reply: (chat, text) => { replyText = text }
  }
  const m = {
    chat: '123@s.whatsapp.net',
    reply: (text) => { replyText = text }
  }

  await animeHandler(m, { conn: fakeConn, text: 'naruto ep:5', args: ['naruto', 'ep:5'] })
  assert.ok(replyText.includes('Por favor, usa solo el nombre del anime para la búsqueda'))
})

test('anime: handler.before handles info and list commands gracefully', async () => {
  global.animeSearches = {
    'test123': {
      title: 'Anime de Prueba',
      type: 'TV',
      episodios: 12,
      description: 'Una sinopsis interesante',
      url: 'https://animeav1.com/media/test',
      image: 'https://cdn.animeav1.com/covers/test.jpg',
      episodesList: Array.from({ length: 12 }, (_, i) => ({ num: i + 1, url: `https://animeav1.com/media/test/${i + 1}` })),
      timestamp: Date.now()
    }
  }

  const sentMessages = []
  const fakeConn = {
    sendMessage: async (chat, content, opts) => {
      sentMessages.push({ chat, content, opts })
    }
  }

  // Probar info
  const mInfo = {
    message: {
      buttonsResponseMessage: {
        selectedButtonId: 'info_test123'
      }
    }
  }
  await animeHandler.before(mInfo, { conn: fakeConn })
  assert.equal(sentMessages.length, 1)
  assert.ok(sentMessages[0].content.text.includes('INFORMACIÓN DETALLADA'))
  assert.ok(sentMessages[0].content.text.includes('Anime de Prueba'))

  // Probar list
  const mList = {
    message: {
      buttonsResponseMessage: {
        selectedButtonId: 'list_test123'
      }
    }
  }
  await animeHandler.before(mList, { conn: fakeConn })
  assert.equal(sentMessages.length, 2)
  assert.ok(sentMessages[1].content.text.includes('LISTA COMPLETA DE EPISODIOS'))
  assert.ok(sentMessages[1].content.text.includes('Total: 12 episodios'))
})

test('anime: handler.before handles expired searches', async () => {
  global.animeSearches = {}

  let replyText = ''
  const m = {
    message: {
      buttonsResponseMessage: {
        selectedButtonId: 'ep_expirada_1'
      }
    },
    reply: (txt) => { replyText = txt }
  }

  await animeHandler.before(m, { conn: {} })
  assert.ok(replyText.includes('La búsqueda ha expirado'))
})
