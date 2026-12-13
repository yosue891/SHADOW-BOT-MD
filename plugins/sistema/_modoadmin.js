export async function before(m, { isAdmin, isMods, isROwner, isOwner }) {
  if (!m.isGroup || !m?.text) return false
  const chat = global.db?.data?.chats?.[m.chat] || {}
  const on = chat.modoadmin === true || chat.modoadmin === 'on' || chat.soloadmin === true
  if (!on) return false
  if (m.fromMe || isAdmin || isMods || isROwner || isOwner) return false
  m.text = ''
  return true
}

export async function modoadmin(m, { args }) {
  const chat = global.db.data.chats[m.chat] || {}
  if (!args[0]) return

  if (args[0].toLowerCase() === "on") {
    chat.modoadmin = true
    global.db.data.chats[m.chat] = chat
  }

  if (args[0].toLowerCase() === "off") {
    chat.modoadmin = false
    global.db.data.chats[m.chat] = chat
  }
}
