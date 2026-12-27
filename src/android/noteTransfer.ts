import { IMPORT_CHUNK_CHARS, IMPORT_MAX_BYTES } from '../shared/types'

// Only the Android transport sees these fields. The application still receives
// updateVocabNote(id, text) once, after every part has been acknowledged.
export interface NotePart {
  token: string
  offset: number
  total: number
}

const EXPIRY = 10 * 60_000
const TOO_LARGE = '手机单条备注最大为 16 MiB，请缩短后再保存。'
const INTERRUPTED = '备注分段传输已中断或过期，请重新保存。'

export async function sendNote(text: string, post: (value: string, part: NotePart) => Promise<unknown>) {
  if (text.length > IMPORT_MAX_BYTES) throw Error(TOO_LARGE)
  const token = crypto.randomUUID()
  let offset = 0
  while (offset < text.length) {
    let end = Math.min(text.length, offset + IMPORT_CHUNK_CHARS)
    // Java receives JSON strings independently. Keep each surrogate pair whole.
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--
    const receipt = await post(text.slice(offset, end), { token, offset, total: text.length })
    if (receipt !== (end === text.length ? undefined : end)) throw Error(INTERRUPTED)
    offset = end
  }
}

type Upload = {
  token: string
  id: number
  total: number
  offset: number
  bytes: number
  expires: number
  pieces: string[]
}

export function createNoteReceiver(clock = () => Date.now()) {
  let active: Upload | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timer)
    active = undefined
  }

  // A normal note save or the first part of a new upload supersedes an
  // unfinished one. Old late replies can never append to another entry.
  function receive(args: unknown[], part: NotePart): { received: number } | { args: [number, string] } {
    const [id, text] = args
    if (!part || typeof part.token !== 'string' || !part.token || part.token.length > 100 ||
        !Number.isSafeInteger(part.total) || part.total <= IMPORT_CHUNK_CHARS ||
        !Number.isSafeInteger(part.offset) || part.offset < 0 ||
        !Number.isSafeInteger(id) || typeof id !== 'number' || id <= 0 || typeof text !== 'string' ||
        !text || text.length > IMPORT_CHUNK_CHARS) throw Error('备注分段数据无效，请重新保存。')
    if (part.total > IMPORT_MAX_BYTES) throw Error(TOO_LARGE)
    if (part.offset === 0) {
      if (active?.token === part.token) {
        clear()
        throw Error(INTERRUPTED)
      }
      clear()
      active = { id, token: part.token, total: part.total, offset: 0, bytes: 0, expires: clock() + EXPIRY, pieces: [] }
      timer = setTimeout(clear, EXPIRY)
    }
    const upload = active
    if (!upload || upload.token !== part.token) throw Error(INTERRUPTED)
    const end = part.offset + text.length
    if (clock() >= upload.expires || id !== upload.id || part.total !== upload.total ||
        part.offset !== upload.offset || end > upload.total ||
        (end < upload.total && text.length < IMPORT_CHUNK_CHARS - 1)) {
      clear()
      throw Error(INTERRUPTED)
    }
    if (text.includes('\0') || /[\ud800-\udfff]/u.test(text)) {
      clear()
      throw Error('备注含有空字符（NUL）或不完整的 Unicode 字符，请检查后再保存。')
    }
    upload.bytes += new TextEncoder().encode(text).length
    if (upload.bytes > IMPORT_MAX_BYTES) {
      clear()
      throw Error(TOO_LARGE)
    }
    upload.pieces.push(text)
    upload.offset = end
    if (end < upload.total) return { received: end }
    clear()
    return { args: [id, upload.pieces.join('')] }
  }
  return { receive, clear }
}
