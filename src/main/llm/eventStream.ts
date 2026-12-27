import { LlmError, readUtf8 } from './transport'

const MAX_STREAM_BYTES = 16 * 1024 * 1024
const MAX_EVENT_CHARS = 256 * 1024

/** Parse SSE framing only. The protocol decoder decides when the model is done. */
export async function readEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onEvent: (event: string, data: string) => boolean
): Promise<void> {
  let event = ''
  let data = ''
  let line = ''
  let afterCR = false
  let complete = false

  function acceptLine(): boolean {
    if (!line) {
      if (data || event === 'error') complete = onEvent(event, data.trim())
      event = ''
      data = ''
      return complete
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = value
    if (field === 'data') data += value + '\n'
    line = ''
    return false
  }

  function append(fragment: string): void {
    if (line.length + data.length + fragment.length > MAX_EVENT_CHARS) {
      throw new LlmError('单条流式消息过大，请缩短原文或更换模型')
    }
    line += fragment
  }

  await readUtf8(body, signal, MAX_STREAM_BYTES, (text) => {
    // Scan only new characters. CRLF can straddle two network reads and a
    // single event may contain several data fields separated by line breaks.
    let start = 0
    for (let i = 0; i < text.length; i++) {
      const char = text[i]
      if (afterCR) {
        afterCR = false
        if (char === '\n') {
          start = i + 1
          continue
        }
      }
      if (char !== '\r' && char !== '\n') continue
      afterCR = char === '\r'
      append(text.slice(start, i))
      start = i + 1
      if (acceptLine() || signal.aborted) return true
    }
    append(text.slice(start))
    return false
  })

  if (complete || signal.aborted) return
  // Some compatible gateways close immediately after their final marker.
  // Only a complete protocol terminator authorizes success, never EOF itself.
  if (line) acceptLine()
  if (data || event) acceptLine()
  if (!complete) throw new LlmError('模型响应中断，译文可能不完整，请重试')
}
