const CANAL_IDS = ["120363403739366547@newsletter", "120363403739366547@newsletter"]
const CANAL_NOMBRES = ["SHADOW-BOT-MD canal uwu", "yosue canal uwu"]
const REDES = [
  'https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O',
  'https://chat.whatsapp.com/I0dMp2fEle7L6RaWBmwlAa',
  'https://github.com/',
  'https://github.com/',
  'minexdt@gmail.com'
]

let lastDateMinute = -1

const handler = m => m
handler.all = async function (m) {
  global.canalIdM = CANAL_IDS
  global.canalNombreM = CANAL_NOMBRES
  const idx = Math.floor(Math.random() * CANAL_IDS.length)
  global.channelRD = { id: CANAL_IDS[idx], name: CANAL_NOMBRES[idx] }

  const now = Date.now() + 3600000
  const currentMinute = Math.floor(now / 60000)
  if (currentMinute !== lastDateMinute) {
    lastDateMinute = currentMinute
    const d = new Date(now)
    global.d = d
    global.locale = 'es'
    global.dia = d.toLocaleDateString('es', { weekday: 'long' })
    global.fecha = d.toLocaleDateString('es', { day: 'numeric', month: 'numeric', year: 'numeric' })
    global.mes = d.toLocaleDateString('es', { month: 'long' })
    global.año = d.toLocaleDateString('es', { year: 'numeric' })
    global.tiempo = d.toLocaleString('en-US', { hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: true })
  }

  global.redes = REDES[Math.floor(Math.random() * REDES.length)]
  global.nombre = m.pushName || 'Anónimo'
  global.packsticker = `〄 𝗦𝗧𝗜𝗖𝗞𝗘𝗥𝗦\n✩ᩚ Usuario » ${global.nombre}\n✦ Bot » ${global.botname}`
  global.packsticker2 = `\n\n${global.dev}`
  const num = m.sender.split('@')[0]
  global.fkontak = {
    key: { participants: "0@s.whatsapp.net", remoteJid: "status@broadcast", fromMe: false, id: "Halo" },
    message: {
      contactMessage: {
        vcard: `BEGIN:VCARD\nVERSION:3.0\nN:Sy;Bot;;;\nFN:y\nitem1.TEL;waid=${num}:${num}\nitem1.X-ABLabel:Ponsel\nEND:VCARD`
      }
    },
    participant: "0@s.whatsapp.net"
  }
}

export default handler
