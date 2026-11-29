const baseCoinReward = 10000;

var handler = async (m, { conn, command }) => {
    let user = global.db.data.users[m.sender] || {};

    user.christmas = user.christmas || 0;

    const currentDate = new Date();
    const cooldown = 30 * 24 * 60 * 60 * 1000;
    let timeRemaining = user.christmas + cooldown - currentDate.getTime();

    if (timeRemaining > 0) {
        return m.reply(`🎅 Ya reclamaste tu regalo navideño este mes. Vuelve en:\n *${msToTime(timeRemaining)}* 🎄`);
    }

    let coinReward = pickRandom([10000, 15000, 20000, 25000]);
    user.coin = (user.coin || 0) + coinReward;
    await m.react('🎄');

    m.reply(`
┏━━━━━━━━━━━━━━━━━━━┓
🎄🎅 *S H A D O W - B O T • N A V I D A D* 🎅🎄
┗━━━━━━━━━━━━━━━━━━━┛

✨ En esta temporada navideña de Shadow Garden,
Lord Shadow te entrega este regalo especial...

🎁 Has recibido: *${coinReward} pesos* 🍬

🎅 UwU ¡Feliz Navidad desde las sombras! 🎄
`);

    user.christmas = new Date().getTime();
}

handler.help = ['navidad', 'christmas', 'regalo'];
handler.tags = ['rpg'];
handler.command = ['navidad', 'christmas', 'regalo', 'regalonavidad'];
handler.group = true;
handler.register = true;

export default handler;

function pickRandom(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function msToTime(duration) {
    var days = Math.floor(duration / (1000 * 60 * 60 * 24));
    var hours = Math.floor((duration % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    var minutes = Math.floor((duration % (1000 * 60 * 60)) / (1000 * 60));

    return `${days} días ${hours} horas ${minutes} minutos`;
}
