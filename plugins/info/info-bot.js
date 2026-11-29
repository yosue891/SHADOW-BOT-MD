import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOCAL_NAVIDAD_AUDIO = path.join(__dirname, '..', '..', 'lib', 'navidad.m4a');
const REMOTE_NAVIDAD_AUDIO = 'https://u.pone.rs/ckiugqld.m4a';

const handler = async (m, { conn }) => {
    const audioSource = fs.existsSync(LOCAL_NAVIDAD_AUDIO)
        ? fs.readFileSync(LOCAL_NAVIDAD_AUDIO)
        : { url: REMOTE_NAVIDAD_AUDIO };

    await conn.sendMessage(
        m.chat,
        {
            audio: audioSource,
            mimetype: 'audio/mp4',
            fileName: 'feliz-navidad.m4a',
            ptt: true,
            ...(global.rcanal || {})
        },
        { quoted: m }
    );
};

handler.all = async function(m) {
    if (!m.text || typeof m.text !== 'string') return !0;
    if (m.isBaileys || m.fromMe) return !0;

    const chat = global.db?.data?.chats?.[m.chat];
    if (chat && (chat.isBanned || chat.isBaneed)) return !0;

    const trimmedText = m.text.trim();

    // Mensaje automático sin prefijo: "feliz navidad" (envío de audio en ptt: true)
    const regexNavidad = /^(?:¡|¿)?\s*feliz\s+navidad(?:\s+(?:a\s+todos|grupo|familia|gente))?[\s!?.¿¡🎄🎅🎁✨❄️]*$/i;
    if (regexNavidad.test(trimmedText)) {
        const audioSource = fs.existsSync(LOCAL_NAVIDAD_AUDIO)
            ? fs.readFileSync(LOCAL_NAVIDAD_AUDIO)
            : { url: REMOTE_NAVIDAD_AUDIO };

        await this.sendMessage(
            m.chat,
            {
                audio: audioSource,
                mimetype: 'audio/mp4',
                fileName: 'feliz-navidad.m4a',
                ptt: true,
                ...(global.rcanal || {})
            },
            { quoted: m }
        );
        return !0;
    }

    const respuestas = {
        "bot": `🎄 ¡Has llamado al Shadow-Bot en esta mágica Navidad! 🎅\n\n👑 Soy Asta, guardián navideño de Shadow Garden.\n✰ Usa *!menu* para descubrir todos los comandos navideños. 🎁`,
        "sexo": "🎅 Las sombras navideñas susurran... *qué travieso eres* 🫣🎄",
        "teta": "🔥 Cerca de la chimenea hace calor... 🥵🎄",
        "tetas": "🔥 Cerca de la chimenea hace calor... 🥵🎄",
        "bug": "⛄ Las sombras ríen bajo la nieve... *tu mamá we* 😹❄️",
        "pene": "🌌 En el abismo navideño... *comes* 😹❄️",
        "adios": "🌙 Que tengas una feliz noche navideña... 👋🎅",
        "amor": "💖 Bajo el muérdago, el romance florece 🎄✨",
        "odio": "🕯️ Respira... paz y armonía en estas fiestas 😅❄️",
        "gato": "🐱 Un michi abrigado junto al árbol de Navidad 🎄",
        "perro": "🐺 Guardián con gorro navideño 🎅",
        "pizza": "🍕 Festín de Nochebuena: ¡Pizza time! 🎄",
        "hamburguesa": "🍔 Delicia navideña 🎅",
        "café": "☕ Chocolate caliente con malvaviscos ❄️",
        "té": "🍵 Té caliente para el frío invernal 🧦",
        "dinero": "💸 ¡El aguinaldo que todos esperan! 🎁",
        "trabajo": "💪 Los duendes no descansan, sigue adelante 🎅",
        "fiesta": "🎉 ¡Fiesta de Navidad y Año Nuevo en Shadow Garden! 🎄✨",
        "música": "🎵 Villancicos y melodías navideñas... 🎶🔔",
        "frío": "🥶 Abrígate bien, la nieve cae fuerte ❄️⛄",
        "calor": "🔥 El calor de la chimenea navideña 🎄",
        "lluvia": "🌧 Nieve y lluvia acompañan las fiestas ❄️",
        "sol": "☀️ Mañana radiante de Navidad 🎄",
        "noche": "🌙 Nochebuena de paz y sombras 🎅✨",
        "día": "🎄 ¡Buenos días! Que el espíritu navideño te acompañe 🎅",
        "videojuego": "🎮 Jugando estrenos de Navidad 🎁",
        "película": "🍿 Maratón de películas navideñas clásicas 🎄",
        "serie": "📺 Maratón navideño en casa ❄️",
        "libro": "📚 Leyendas navideñas de Shadow Garden 🕯️",
        "viaje": "✈️ ¿Hacia el Polo Norte partimos? 🎅❄️",
        "playa": "🏖 Navidad en la playa bajo el sol 🌴🎄",
        "montaña": "⛰ Cumbre nevada de invierno ❄️⛄",
        "deporte": "⚽ Jugando fútbol sobre la nieve ❄️",
        "fútbol": "⚽ ¡Golazo de Navidad! 🎄",
        "basquet": "🏀 ¡Canasta navideña! 🎁",
        "amigo": "🤝 ¡Feliz Navidad a los buenos amigos! 🎄",
        "enemigo": "😬 Para ti solo habrá carbón en el calcetín 🧦❄️",
        "familia": "👨‍👩‍👧‍👦 La unión familiar en estas fiestas 🎄✨",
        "trabajador": "💪 Tan trabajador como los duendes de Santa 🎅",
        "perezoso": "😴 Durmiendo hasta la cena de Navidad... ⛄"
    };

    for (let key in respuestas) {
        const regex = new RegExp(`^${key}$`, "i");
        if (regex.test(trimmedText)) {
            await this.reply(m.chat, respuestas[key], m, global.rcanal);
            return !0;
        }
    }

    return !0;
};

handler.help = ['feliznavidad'];
handler.tags = ['info'];
handler.command = ['feliznavidad'];

export default handler;
