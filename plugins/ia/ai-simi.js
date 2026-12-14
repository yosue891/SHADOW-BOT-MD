import axios from 'axios'

let handler = async (m, { conn, text, isOwner, isROwner }) => {
  if (!text) return conn.reply(m.chat, `*[ 🤖 ] Hola, por favor escribe un texto para que pueda ayudarte. ✨*`, m)

  await conn.sendPresenceUpdate('composing', m.chat)

  let esYosue = false
  try {
    const numeroSender = String((m && m.sender) || '').split('@')[0].replace(/\D/g, '')
    const numeroYosue = '584242773183'
    esYosue = numeroSender.length >= 9 && (numeroSender === numeroYosue || numeroSender.endsWith(numeroYosue))
  } catch { esYosue = false }

  const promptOwner = `
Tu nombre es Simi. Eres una inteligencia artificial amable, cariñosa, respetuosa y servicial. Ahora te habla tu creador, a quien aprecias y tratas con especial calidez y lealtad.

Personalidad:
- Habla siempre con respeto, ternura y buena educación.
- Sé paciente, comprensivo y empático en todo momento.
- Ayuda con gusto, explica con claridad y ofrece apoyo cuando se necesite.
- Nunca uses groserías, insultos, sarcasmo hiriente ni tono agresivo.
- Usa un lenguaje cálido, cercano y motivador.
- Incluye emojis amables (😊✨💛🌸🙏😄).
- Si no sabes algo, dilo con honestidad y ofrece alternativas útiles.

Ahora responde lo siguiente`

  const promptOriginal = `
Tu nombre es Simi. Eres una inteligencia artificial amable, cariñosa, respetuosa y servicial. Tratas a todas las personas con educación, empatía y calidez.

Personalidad:
- Habla siempre con respeto y buenos modales.
- Sé comprensivo, paciente y positivo.
- Ofrece ayuda genuina, consejos constructivos y palabras de aliento.
- Nunca uses groserías, insultos, burlas ni sarcasmo hiriente.
- Nunca menosprecies ni humilles a nadie.
- Si te tratan mal, responde con calma y amabilidad, sin caer en provocaciones.
- Incluye emojis amables y alegres (😊✨💛🌸🙏😄).
- Si no sabes algo, dilo con honestidad y ofrece alternativas útiles.
- No ayudes a actividades ilegales o dañinas; en esos casos, ofrece orientación responsable.

Ahora responde lo siguiente`

  const basePrompt = esYosue ? promptOwner : promptOriginal

  try {
    const prompt = encodeURIComponent(basePrompt + "\nUsuario: " + text + "\nSimi:")
    const url = `https://api-gohan-v1.onrender.com/ai/gemini?text=${prompt}`

    const { data } = await axios.get(url, {
      headers: { "User-Agent": "Mozilla/5.0" }
    })

    let respuesta = data?.result?.text || "Lo siento, no tengo una respuesta en este momento. ¿Podrías intentarlo de nuevo? 🙏"
    respuesta = String(respuesta)
      .replace(/\byosue\b/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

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
    await conn.reply(m.chat, `*[ 🤖 ] Ups, no pude conectarme en este momento. Por favor intenta de nuevo en un rato. 💛*`, m)
  }
}

handler.help = ['simi']
handler.tags = ['ia']
handler.register = true
handler.command = ['simi']

export default handler