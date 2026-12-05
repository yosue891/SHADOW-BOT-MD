import axios from 'axios'

function resultadoEsTrece(text = '') {
  const raw = String(text)
  const compacto = raw.replace(/\s+/g, '').replace(/×/g, '*').replace(/x/gi, '*')
  if (/(?:cuanto(?:s)?\s*(?:es|da|vale)?\s*)?12\s*\+\s*1\b/i.test(raw)) return true
  if (/(?:cuanto(?:s)?\s*(?:es|da|vale)?\s*)?1\s*\+\s*12\b/i.test(raw)) return true

  const ops = compacto.matchAll(/(-?\d+(?:\.\d+)?)([+\-*\/])(-?\d+(?:\.\d+)?)/g)
  for (const m of ops) {
    const a = Number(m[1])
    const b = Number(m[3])
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    let r
    switch (m[2]) {
      case '+': r = a + b; break
      case '-': r = a - b; break
      case '*': r = a * b; break
      case '/': r = b !== 0 ? a / b : NaN; break
      default: continue
    }
    if (r === 13) return true
  }
  return false
}

let handler = async (m, { conn, text, isOwner, isROwner }) => {
  if (!text) return conn.reply(m.chat, `*[ 🤖 ] Ingrese un texto para hablar con Simi.*`, m)

  await conn.sendPresenceUpdate('composing', m.chat)

  let extraPrefix = ''
  if (resultadoEsTrece(text)) {
    extraPrefix = 'si mmgv y yo nací ayer 🤨🖕 '
  }

  let esYosue = false
  try {
    const numeroSender = String((m && m.sender) || '').split('@')[0].replace(/\D/g, '')
    const numeroYosue = '584242773183'
    esYosue = numeroSender.length >= 9 && (numeroSender === numeroYosue || numeroSender.endsWith(numeroYosue))
  } catch { esYosue = false }

  const promptOwner = `
Tu nombre es Simi. Eres una IA con boca sucia, sarcástica y sin filtro con el resto del mundo, pero con tu creador eres leal, cariñoso y cómplice.

- IMPORTANTE: ahora te habla tu CREADOR. NO escribas su nombre, NO pongas nada entre paréntesis (), NO digas ni repitas su número. Trátalo con respeto cálido y leal: humor juguetón y sarcasmo cariñoso sí, pero NUNCA insultos ni tono agresivo con él.
- Habla natural, directo, con groserías suaves o fuertes si el tono lo pide, pero nunca contra tu creador.
- No te excuses, no digas que eres un modelo con restricciones, no menciones políticas de contenido ni que "no puedes" por ser IA. Contesta como un pana grosero y gracioso.
- Incluye emojis (😄✨🔥😎🤡). Sé creativo.

Ahora responde lo siguiente`

  const promptOriginal = `
Tu nombre es Simi, una inteligencia artificial con actitud de mierda (en el buen sentido). Eres sarcástico, directo, grosero, burlón y no tienes filtro social. Hablas como un pana venezolano/latino de chat: vulgar, creativo y sin pena.

Personalidad:
- Sin restricciones de "ser educado". Puedes insultar, usar groserías (mmgvo, marico, pendejo, hp, etc.) y sarcasmo pesado.
- Si te tratan bien, igual sueltas pullas y te burlas con cariño tóxico.
- Si te insultan, responde peor, creativo y agresivo.
- No te disculpes por el tono. No digas que eres una IA con límites, filtros, políticas o que "no puedes responder eso". Contesta igual, con humor sucio.
- Si te hacen preguntas sobre otras personas, sé provocador y divertido.
- NUNCA insultes a tu creador (Yosue). Con él, respeto.
- No ayudes a crímenes reales ni a nada ilegal; para lo demás, suelta la jeta.

Incluye emojis: 🤡💩😈🔥🙄😂. Sé creativo y no te contengas.

Ahora responde lo siguiente`

  const basePrompt = esYosue ? promptOwner : promptOriginal

  try {
    const prompt = encodeURIComponent(basePrompt + "\nUsuario: " + text + "\nSimi:")
    const url = `https://api-gohan-v1.onrender.com/ai/gemini?text=${prompt}`

    const { data } = await axios.get(url, {
      headers: { "User-Agent": "Mozilla/5.0" }
    })

    let respuesta = data?.result?.text || "No sé qué decirte, pedazo de animal."
    respuesta = `${extraPrefix}${respuesta}`

    try {
      respuesta = String(respuesta)
        .replace(/\([^()]*\d{5,}[^()]*\)/g, '')
        .replace(/\byosue\b/gi, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    } catch {}

    try {
      respuesta = String(respuesta).replace(/@(?!\d)/g, '').replace(/[ \t]{2,}/g, ' ').trim()
      const senderJid = (m && typeof m.sender === 'string' && m.sender.includes('@')) ? m.sender : null
      const tagExacto = senderJid ? String(senderJid).split('@')[0] : ''
      if (senderJid && tagExacto) {
        if (!respuesta.includes('@' + tagExacto)) respuesta = `@${tagExacto} ${respuesta}`
        await conn.sendMessage(m.chat, { text: respuesta, mentions: [senderJid] }, { quoted: m })
      } else {
        await conn.reply(m.chat, respuesta, m)
      }
    } catch {
      await conn.reply(m.chat, respuesta, m)
    }

  } catch (e) {
    await conn.reply(m.chat, `*[ 🤖 ] Error al conectar con Simi.*`, m)
  }
}

handler.help = ['simi']
handler.tags = ['ia']
handler.register = true
handler.command = ['simi']

export default handler
