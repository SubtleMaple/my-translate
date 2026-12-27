/** Shared boundary for Electron net.fetch, Android's native bridge and offline tests. */
export class LlmError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'LlmError'
  }
}

let fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init)

export function setFetchImpl(impl: typeof fetch): void {
  fetchImpl = impl
}

// Only fixed messages cross IPC or enter a failed vocabulary record. Providers
// and proxies can echo request headers, URLs or source text in their error bodies.
function httpError(status: number): LlmError {
  const code = '（' + status + '）'
  let reason = '请求失败' + code
  if (status >= 300 && status < 400) reason = '接口发生重定向，请填写最终 Base URL'
  else if (status === 400) reason = '请求被拒绝（400），请检查模型名称和协议'
  else if (status === 401 || status === 403) reason = 'API Key 无效或已过期' + code
  else if (status === 404) reason = '接口地址不存在（404），请检查 Base URL 是否需要以 /v1 结尾'
  else if (status === 413) reason = '内容过长（413），请分段重试'
  else if (status === 429) reason = '请求过于频繁或额度不足（429）'
  else if (status >= 500) reason = '模型服务方错误' + code + '，请稍后重试'
  return new LlmError(reason, status)
}

function transportError(error: unknown): LlmError {
  if (error instanceof LlmError) return error
  // The Android host produces these fixed diagnostics before a Response exists.
  if (error instanceof Error && [
    '模型地址必须使用 HTTPS',
    '接口发生重定向，请直接填写最终 HTTPS 地址',
    '模型请求过多，请稍后重试',
    '响应内容过大',
    '无法连接模型服务，请检查网络、HTTPS 地址和手机代理设置'
  ].includes(error.message)) return new LlmError(error.message)
  return new LlmError('网络连接失败，请检查网络、代理和最终 Base URL')
}

export interface ModelRequest {
  url: string
  headers: Record<string, string>
  body: string
}

export interface RequestOptions {
  timeoutMs: number
  signal?: AbortSignal
}

/**
 * One deadline covers opening the connection AND consuming the response. Racing
 * the abort also settles callers when a transport ignores its signal. In that
 * case the late Response must never reach the parser or emit a translation.
 */
export async function requestModel<T>(
  request: ModelRequest,
  { timeoutMs, signal }: RequestOptions,
  consume: (body: ReadableStream<Uint8Array>, signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (signal?.aborted) throw new LlmError('查询已取消')
  const controller = new AbortController()
  const abort = () => controller.abort()
  const deadline = setTimeout(abort, timeoutMs)
  signal?.addEventListener('abort', abort, { once: true })
  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => {
      reject(new LlmError(signal?.aborted ? '查询已取消' : '请求超时，请检查网络或 Base URL'))
    }, { once: true })
  })

  const send = async () => {
    const res = await fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store'
    })
    if (controller.signal.aborted || res.redirected || !res.ok) {
      void res.body?.cancel().catch(() => {})
      throw httpError(res.redirected ? 302 : res.status)
    }
    if (!res.body) throw new LlmError('模型没有返回内容，请重试')
    return consume(res.body, controller.signal)
  }

  try {
    return await Promise.race([interrupted, send()])
  } catch (error) {
    throw transportError(error)
  } finally {
    clearTimeout(deadline)
    signal?.removeEventListener('abort', abort)
    // Chromium can keep the socket open after ReadableStream.cancel(). End
    // the private fetch as well when an SSE marker or HTTP status suffices.
    controller.abort()
  }
}

/** Return true from onText to stop reading immediately after a protocol terminator. */
export async function readUtf8(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  maxBytes: number,
  onText: (text: string) => boolean
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  let size = 0
  let eof = false
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (signal.aborted) return
      eof = done
      size += value?.byteLength ?? 0
      if (size > maxBytes) throw new LlmError('模型响应内容过大，请分段重试')
      let text: string
      try {
        // Chromium 83 rejects an explicit undefined buffer with options. The
        // no-argument flush also validates any incomplete UTF-8 at EOF.
        text = done ? decoder.decode() : decoder.decode(value, { stream: true })
      } catch {
        throw new LlmError('模型响应的 UTF-8 编码无效或不完整，请重试')
      }
      if ((text && onText(text)) || done) return
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!eof && !signal.aborted) cancel()
    reader.releaseLock()
  }
}
