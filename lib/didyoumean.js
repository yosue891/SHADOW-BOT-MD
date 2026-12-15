import { generateWAMessageFromContent, prepareWAMessageMedia } from '@whiskeysockets/baileys'

const IMG = 'https://u.pone.rs/lyxydpcg.jpg'
const CHANNEL_URL = 'https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O'
const LOCATION = {
  lat: 35.6762,
  long: 139.6503,
  name: '🎄 Shadow Garden',
  address: 'Eminence in Shadow • Navidad'
}

function levenshtein(a, b) {
  a = String(a)
  b = String(b)
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  const dp = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array(n + 1)
    row[0] = i
    return row
  })
  for (let j = 0; j <= n; j++) dp[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }
  return dp[m][n]
}

export function mejorComando(escrito, comandos) {
  const q = String(escrito || '').toLowerCase().trim()
  if (q.length < 2) return null
  let best = null
  let bestD = Infinity
  for (const c of comandos) {
    const cmd = String(c || '').toLowerCase()
    if (!cmd || cmd === q) continue
    if (Math.abs(cmd.length - q.length) > 3) continue
    const d = levenshtein(q, cmd)
    if (d < bestD) {
      bestD = d
      best = cmd
    }
  }
  const max = q.length <= 4 ? 1 : q.length <= 7 ? 2 : 3
  if (!best || bestD === 0 || bestD > max) return null
  return best
}

async function thumb() {
  try {
    const r = await fetch(IMG, { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return Buffer.alloc(0)
    return Buffer.from(await r.arrayBuffer())
  } catch {
    return Buffer.alloc(0)
  }
}

export async function enviarDidYouMean(conn, m, { usedPrefix, escrito, sugerido }) {
  const pref = usedPrefix || '.'
  try { await conn.sendPresenceUpdate?.('composing', m.chat) } catch {}
  await new Promise((r) => setTimeout(r, 700))
  const jpegThumbnail = await thumb()
  const nombre = m.pushName || m.name || 'usuario'
  const title = `😅 ¿Te confundiste, ${nombre}?`
  const subtitle = 'Shadow Garden'
  const bodyText = sugerido
    ? ("> ❄️ Escribiste *" + pref + escrito + "* y ese comando no existe.\n\n" +
      "> ✨ ¿No quisiste decir *" + pref + sugerido + "*?\n" +
      "> Toca el botón o mándalo otra vez.")
    : ("> ❄️ Escribiste *" + pref + escrito + "* y ese comando no existe.\n\n" +
      "> ✨ Revisa el menú con *" + pref + "menu* si buscabas otra cosa.")
  const footerText = '🎄 Shadow-BOT-MD • Navidad'

  const cmdBtn = sugerido || 'menu'
  const sections = [{
    title: 'Sugerencia',
    rows: [{
      header: sugerido ? '✨ Comando parecido' : '✨ Menú',
      title: `${pref}${cmdBtn}`,
      description: sugerido ? 'Ejecutar esta sugerencia' : 'Ver comandos del bot',
      id: `${pref}${cmdBtn}`
    }]
  }]

  let imgMsg = null
  try {
    const media = await prepareWAMessageMedia(
      { image: { url: IMG } },
      { upload: conn.waUploadToServer }
    )
    imgMsg = media?.imageMessage
  } catch {}

  const header = {
    title,
    subtitle,
    hasMediaAttachment: Boolean(imgMsg || jpegThumbnail?.length),
    ...(imgMsg ? { imageMessage: imgMsg } : {
      locationMessage: {
        degreesLatitude: LOCATION.lat,
        degreesLongitude: LOCATION.long,
        name: LOCATION.name,
        address: LOCATION.address,
        jpegThumbnail: jpegThumbnail?.length ? jpegThumbnail : undefined
      }
    })
  }

  const content = {
    interactiveMessage: {
      header,
      body: { text: bodyText },
      footer: { text: footerText },
      nativeFlowMessage: {
        messageVersion: 1,
        buttons: [
          {
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
              title: '⁤',
              sections,
              icon: 'DEFAULT'
            })
          },
          {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: 'Canal',
              url: global.channelRD?.url || CHANNEL_URL,
              merchant_url: global.channelRD?.url || CHANNEL_URL,
              icon: 'PROMOTION'
            })
          },
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: `${pref}${cmdBtn}`,
              id: `${pref}${cmdBtn}`,
              icon: 'DOCUMENT'
            })
          }
        ]
      }
    }
  }

  const msg = generateWAMessageFromContent(m.chat, content, { userJid: conn.user?.id, quoted: m })
  await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id })
  try { await conn.sendPresenceUpdate?.('paused', m.chat) } catch {}
}
