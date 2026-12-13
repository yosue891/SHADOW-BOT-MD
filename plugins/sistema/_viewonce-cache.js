import { ingestRawViewOnce, isRawViewOnce } from '../../lib/viewonce-cache.js'

export async function all(m, { conn } = {}) {
  try {
    const sock = conn || this
    const raw = m?.vM || m
    if (isRawViewOnce(raw) || isRawViewOnce({ message: m?.message, key: m?.key })) {
      await ingestRawViewOnce(sock, { message: m.message, key: m.key, participant: m.sender })
    }
  } catch (e) {
    console.warn('[viewonce-cache]', e?.message || e)
  }
}
