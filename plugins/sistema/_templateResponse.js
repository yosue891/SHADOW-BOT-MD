import { proto, generateWAMessage, areJidsSameUser, getInteractiveResponse } from '@whiskeysockets/baileys'

export async function all(m, { chatUpdate } = {}) {
  if (m.isBaileys) {
    return
  }
  if (!m.message) {
    return
  }

  let msgContent = m.message
  while (
    msgContent?.viewOnceMessage?.message ||
    msgContent?.viewOnceMessageV2?.message ||
    msgContent?.documentWithCaptionMessage?.message ||
    msgContent?.ephemeralMessage?.message
  ) {
    msgContent =
      msgContent.viewOnceMessage?.message ||
      msgContent.viewOnceMessageV2?.message ||
      msgContent.documentWithCaptionMessage?.message ||
      msgContent.ephemeralMessage?.message
  }

  if (
    !(
      msgContent.buttonsResponseMessage ||
      msgContent.templateButtonReplyMessage ||
      msgContent.listResponseMessage ||
      msgContent.interactiveResponseMessage
    )
  ) {
    return
  }

  let id = ""
  let text = ""

  const parsedInteractive = typeof getInteractiveResponse === "function" ? getInteractiveResponse(m) : undefined; if (parsedInteractive) { id = parsedInteractive.id || ""; text = parsedInteractive.text || parsedInteractive.title || parsedInteractive.description || ""; if (parsedInteractive.type === "native_flow" && parsedInteractive.params) { const p = parsedInteractive.params; id = id || p?.selectedRowId || p?.selected_row_id || ""; if (p?.response_json) { let nested = p.response_json; if (typeof nested === "string") { try { nested = JSON.parse(nested) } catch { nested = {} } } id = id || nested?.id || nested?.selectedRowId || nested?.selected_row_id || ""; text = text || nested?.title || nested?.description || "" } text = text || p?.title || "" } }
  if (!id && !text && msgContent.buttonsResponseMessage) {
    id = msgContent.buttonsResponseMessage.selectedButtonId || ""
    text = msgContent.buttonsResponseMessage.selectedDisplayText || ""
  } else if (msgContent.templateButtonReplyMessage) {
    id = msgContent.templateButtonReplyMessage.selectedId || ""
    text = msgContent.templateButtonReplyMessage.selectedDisplayText || ""
  } else if (msgContent.listResponseMessage) {
    id = msgContent.listResponseMessage.singleSelectReply?.selectedRowId || ""
    text = msgContent.listResponseMessage.title || msgContent.listResponseMessage.description || ""
  } else if (msgContent.interactiveResponseMessage) {
    const native = msgContent.interactiveResponseMessage.nativeFlowResponseMessage
    if (native) {
      let params = native.paramsJson
      if (typeof params === "string") {
        try {
          params = JSON.parse(params)
        } catch {
          params = {}
        }
      }
      id = params?.id || params?.selectedRowId || params?.selected_row_id || ""
      if (params?.response_json) {
        let nested = params.response_json
        if (typeof nested === "string") {
          try {
            nested = JSON.parse(nested)
          } catch {
            nested = {}
          }
        }
        id = id || nested?.id || nested?.selectedRowId || nested?.selected_row_id || ""
        text = text || nested?.title || nested?.description || ""
      }
      text = text || params?.title || msgContent.interactiveResponseMessage.body?.text || ""
    }
  }

  id = typeof id === "string" ? id.trim() : ""
  text = typeof text === "string" ? text.trim() : ""

  let isIdMessage = false
  let usedPrefix

  if (id) {
    for (const name in global.plugins) {
      const plugin = global.plugins[name]
      if (!plugin || plugin.disabled) {
        continue
      }
      if (!(typeof globalThis.opts !== "undefined" && globalThis.opts["restrict"])) {
        if (plugin.tags && plugin.tags.includes("admin")) {
          continue
        }
      }
      if (typeof plugin !== "function" && typeof plugin.default !== "function") {
        continue
      }
      if (!plugin.command) {
        continue
      }
      const str2Regex = (str) => str.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&")
      const _prefix = plugin.customPrefix ? plugin.customPrefix : this.prefix ? this.prefix : global.prefix
      const match = (
        _prefix instanceof RegExp
          ? [[_prefix.exec(id), _prefix]]
          : Array.isArray(_prefix)
          ? _prefix.map((p) => {
              const re = p instanceof RegExp ? p : new RegExp(str2Regex(p))
              return [re.exec(id), re]
            })
          : typeof _prefix === "string"
          ? [[new RegExp(str2Regex(_prefix)).exec(id), new RegExp(str2Regex(_prefix))]]
          : [[[], new RegExp()]]
      ).find((p) => p[0])

      if (match && (usedPrefix = (match[0] || "")[0])) {
        const noPrefix = id.replace(usedPrefix, "")
        let [command] = noPrefix.trim().split` `.filter((v) => v)
        command = (command || "").toLowerCase()
        const isId =
          plugin.command instanceof RegExp
            ? plugin.command.test(command)
            : Array.isArray(plugin.command)
            ? plugin.command.some((cmd) => (cmd instanceof RegExp ? cmd.test(command) : cmd === command))
            : typeof plugin.command === "string"
            ? plugin.command === command
            : false
        if (!isId) {
          continue
        }
        isIdMessage = true
        break
      }
    }
  }

  const finalText = (isIdMessage ? id : (id || text)).trim()
  if (!finalText) {
    return
  }

  let messages
  try {
    messages = await generateWAMessage(
      m.chat,
      { text: finalText, mentions: m.mentionedJid },
      {
        userJid: this.user.id,
        quoted: m.quoted && m.quoted.fakeObj
      }
    )
  } catch (e) {
    console.error("Error generando mensaje con quoted, intentando sin quoted:", e)
    try {
      messages = await generateWAMessage(
        m.chat,
        { text: finalText, mentions: m.mentionedJid },
        {
          userJid: this.user.id
        }
      )
    } catch (e2) {
      console.error("Error generando mensaje sin quoted:", e2)
      return
    }
  }

  messages.key.fromMe = areJidsSameUser(m.sender, this.user.id)
  messages.key.id = m.key.id
  messages.pushName = m.name
  if (m.isGroup) {
    messages.key.participant = messages.participant = m.sender
  }
  const msg = {
    ...chatUpdate,
    messages: [proto.WebMessageInfo.fromObject(messages)].map((v) => ((v.conn = this), v)),
    type: "append",
    isSynthetic: true
  }
  this.ev.emit("messages.upsert", msg)
}
