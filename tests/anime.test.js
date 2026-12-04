import test from 'node:test'
import assert from 'node:assert/strict'
import animeHandler, {
  parseDescarga,
  downloadMegaNative,
  downloadMegaHybrid,
  searchAnime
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

test('anime: handler prompts with Christmas theme when no query is given', async () => {
  let replyText = ''
  const fakeConn = {
    sendMessage: async () => {},
    reply: (chat, text) => { replyText = text }
  }
  const m = {
    chat: '123@s.whatsapp.net',
    reply: (text) => { replyText = text }
  }

  await animeHandler(m, { conn: fakeConn, text: '', args: [], usedPrefix: '.' })
  assert.ok(replyText.includes('NAVIDAD') || replyText.includes('🎄'), 'Debe incluir temática navideña')
})

test('anime: searchAnime resolves English query "the eminence in shadow"', async () => {
  const results = await searchAnime('the eminence in shadow')
  assert.ok(results.length > 0, 'Debe encontrar resultados para The Eminence in Shadow')
  assert.ok(
    results[0].title.toLowerCase().includes('kage no jitsuryokusha') ||
    results[0].slug.includes('kage-no-jitsuryokusha'),
    'El primer resultado debe ser Kage no Jitsuryokusha ni Naritakute'
  )
})

test('anime: handler sends interactive select menu with Christmas theme, all chapters and seasons', async () => {
  const sentRelay = []
  const fakeConn = {
    relayMessage: async (chat, msg, opts) => {
      sentRelay.push({ chat, msg, opts })
      return {}
    },
    sendMessage: async () => ({})
  }

  const m = {
    chat: '123@s.whatsapp.net',
    sender: '123@s.whatsapp.net',
    key: { id: 'msg-test' }
  }

  await animeHandler(m, {
    conn: fakeConn,
    text: 'the eminence in shadow',
    args: ['the', 'eminence', 'in', 'shadow'],
    usedPrefix: '.'
  })

  assert.equal(sentRelay.length, 1, 'Debe enviar un mensaje interactivo mediante relayMessage')
  const interactive = sentRelay[0].msg?.viewOnceMessage?.message?.interactiveMessage
  assert.ok(interactive, 'Debe contener interactiveMessage')

  const buttons = interactive.nativeFlowMessage?.buttons || []
  assert.ok(buttons.length >= 1, 'Debe tener botones de flujo nativo')

  const select = JSON.parse(buttons[0].buttonParamsJson)
  assert.equal(select.title, '🍿 Seleccionar Capítulo / Temporada')
  assert.ok(select.sections.length >= 2, 'Debe tener al menos temporadas/capítulos y opciones')

  // Verificar que los capítulos de la temporada 1 estén presentes
  const capSection = select.sections.find(s => s.title.includes('CAPÍTULOS'))
  assert.ok(capSection, 'Debe existir una sección de capítulos')
  assert.equal(capSection.rows.length, 20, 'Deben salir todos los 20 capítulos')
})

test('anime: handler.before handles info and list without expiration and prevents duplicates', async () => {
  global.animeSearches = {
    'anime-test': {
      slug: 'anime-test',
      title: 'Anime Navideño de Prueba',
      type: 'TV',
      episodios: 12,
      description: 'Una sinopsis interesante',
      url: 'https://animeav1.com/media/anime-test',
      image: 'https://cdn.animeav1.com/covers/test.jpg',
      episodesList: Array.from({ length: 12 }, (_, i) => ({ num: i + 1, url: `https://animeav1.com/media/anime-test/${i + 1}` }))
    }
  }

  const sentMessages = []
  const fakeConn = {
    sendMessage: async (chat, content, opts) => {
      sentMessages.push({ chat, content, opts })
    }
  }

  // Info
  const mInfo = {
    chat: '123@s.whatsapp.net',
    text: 'info_anime-test'
  }
  const resInfo1 = await animeHandler.before(mInfo, { conn: fakeConn, usedPrefix: '.' })
  assert.equal(resInfo1, true, 'Debe retornar true para consumir el evento')
  assert.equal(sentMessages.length, 1)
  assert.ok(sentMessages[0].content.text.includes('INFORMACIÓN NAVIDEÑA'))
  assert.ok(sentMessages[0].content.text.includes('Anime Navideño de Prueba'))

  // Re-envío duplicado inmediato (bloqueado por action lock)
  const resInfoDuplicate = await animeHandler.before(mInfo, { conn: fakeConn, usedPrefix: '.' })
  assert.equal(resInfoDuplicate, true)
  assert.equal(sentMessages.length, 1, 'No debe enviar un segundo mensaje duplicado')

  // List
  const mList = {
    chat: '123@s.whatsapp.net',
    text: 'list_anime-test'
  }
  const resList = await animeHandler.before(mList, { conn: fakeConn, usedPrefix: '.' })
  assert.equal(resList, true)
  assert.equal(sentMessages.length, 2)
  assert.ok(sentMessages[1].content.text.includes('LISTA DE CAPÍTULOS NAVIDEÑA'))
  assert.ok(sentMessages[1].content.text.includes('12 capítulos'))
})
