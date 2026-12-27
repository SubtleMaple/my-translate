import { decodeBytes } from './native'

type Packet =
  | { id: string; type: 'headers'; status: number }
  | { id: string; type: 'chunk'; data: string }
  | { id: string; type: 'end' }
  | { id: string; type: 'error'; message?: string }

const requests = new Map<string, (packet: Packet) => void>()

export function receiveNetwork(packet: Packet): void {
  requests.get(packet.id)?.(packet)
}

/** Model POST transport. Cancel the Java connection on reader.cancel() as
 * well as signal.abort(), and drop packets already queued on Android's UI thread. */
export const nativeFetch: typeof fetch = (input, init = {}) => new Promise<Response>((resolve, reject) => {
  const id = crypto.randomUUID()
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined

  function cleanup(): boolean {
    init.signal?.removeEventListener('abort', abort)
    return requests.delete(id)
  }
  function cancel(): void {
    if (cleanup()) AndroidHost.cancel(id)
  }
  function fail(error: Error): void {
    if (stream) stream.error(error)
    else reject(error)
    cleanup()
  }
  function abort(): void {
    cancel()
    fail(new DOMException('Aborted', 'AbortError'))
  }

  if (init.signal?.aborted) {
    abort()
    return
  }
  requests.set(id, packet => {
    try {
      if (packet.type === 'error') {
        fail(Error(packet.message || '网络连接失败'))
      } else if (packet.type === 'headers' && !stream) {
        const status = packet.status
        if (!Number.isInteger(status) || status < 200 || status > 599) throw Error()
        if (status === 204 || status === 205 || status >= 300) {
          // The host sends status only for HTTP failures. A Response with
          // status 204/205/304 must have a null body per the Fetch standard.
          resolve(new Response(null, { status }))
          cleanup()
          return
        }
        const body = new ReadableStream<Uint8Array>({
          start(controller) { stream = controller },
          cancel
        })
        resolve(new Response(body, { status }))
      } else if (packet.type === 'chunk' && stream) {
        stream.enqueue(decodeBytes(packet.data))
      } else if (packet.type === 'end' && stream) {
        stream.close()
        cleanup()
      } else {
        throw Error()
      }
    } catch {
      cancel()
      fail(Error('网络响应格式无效'))
    }
  })
  init.signal?.addEventListener('abort', abort, { once: true })
  try {
    AndroidHost.request(JSON.stringify({
      id, url: String(input), headers: Object.fromEntries(new Headers(init.headers)), body: init.body
    }))
  } catch {
    fail(Error('无法发送模型请求'))
  }
})
