const linkRegex = /(chat\.whatsapp\.com\/[0-9A-Za-z]{20,24})|(z?https:\/\/whatsapp\.com\/channel\/[0-9A-Za-z]{20,24})/i
const allowedLinks = ['https://whatsapp.com/channel/0029Vb64nWqLo4hb8cuxe23n']
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

export async function before(m, { conn, isAdmin, isBotAdmin, isMods }) {
  if (!m.isGroup || !m?.text || isAdmin || isMods || !isBotAdmin) return
  const chat = global?.db?.data?.chats?.[m.chat]
  if (!chat?.antilink) return
  if (!linkRegex.test(m.text)) return
  if (allowedLinks.some(link => m.text.includes(link))) return
  const linkThisGroup = `https://chat.whatsapp.com/${await conn.groupInviteCode(m.chat)}`
  if (m.text.includes(linkThisGroup)) return !0
  if (m.key.participant !== conn.user.jid) {
    await delay(1000 + Math.floor(Math.random() * 3000))
    await conn.sendMessage(m.chat, { delete: { remoteJid: m.chat, fromMe: false, id: m.key.id, participant: m.key.participant } })
    await delay(2000 + Math.floor(Math.random() * 2000))
    await conn.groupParticipantsUpdate(m.chat, [m.key.participant], 'remove')
  }
}
