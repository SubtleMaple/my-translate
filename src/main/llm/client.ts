import { getActiveLlm } from '../../shared/llm'
import type { LlmSettings, TestConnectionResult } from '../../shared/types'
import { readEvents } from './eventStream'
import { decodeCompletion, decodeEvent, encodeChat, type ChatMessage } from './protocol'
import { LlmError, readUtf8, requestModel, type RequestOptions } from './transport'

export { LlmError, setFetchImpl } from './transport'
export type { ChatMessage } from './protocol'

const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_OUTPUT_CHARS = 256 * 1024

interface CompletionOptions extends Partial<RequestOptions> {
  maxTokens?: number
}

async function complete(
  settings: LlmSettings,
  messages: ChatMessage[],
  { maxTokens = 1024, timeoutMs = 30_000, signal }: CompletionOptions,
  probe: boolean
): Promise<string> {
  const provider = getActiveLlm(settings)
  const request = encodeChat(provider, messages, false, maxTokens)
  return requestModel(request, { timeoutMs, signal }, async (body, requestSignal) => {
    let json = ''
    await readUtf8(body, requestSignal, MAX_JSON_BYTES, text => {
      json += text
      return false
    })
    return decodeCompletion(provider.type, json, probe)
  })
}

export function chatCompletion(
  settings: LlmSettings,
  messages: ChatMessage[],
  options: CompletionOptions = {}
): Promise<string> {
  return complete(settings, messages, options, false)
}

export async function streamCompletion(
  settings: LlmSettings,
  messages: ChatMessage[],
  options: RequestOptions,
  onChunk: (delta: string) => void
): Promise<string> {
  const provider = getActiveLlm(settings)
  const request = encodeChat(provider, messages, true)
  return requestModel(request, options, async (body, signal) => {
    let output = ''
    await readEvents(body, signal, (event, payload) => {
      const { text, done } = decodeEvent(provider.type, event, payload)
      if (text) {
        if (output.length + text.length > MAX_OUTPUT_CHARS) {
          throw new LlmError('译文过长，结果不完整，请分段翻译')
        }
        output += text
        onChunk(text)
      }
      return Boolean(done)
    })
    if (!output.trim()) throw new LlmError('模型没有返回译文，请检查思考模式或更换模型')
    return output
  })
}

export async function testConnection(settings: LlmSettings): Promise<TestConnectionResult> {
  try {
    await complete(settings, [{ role: 'user', content: 'Hi' }], {
      maxTokens: settings.type === 'anthropic' ? 32 : 1,
      timeoutMs: 15_000
    }, true)
    return { ok: true, message: '连接成功，模型可用' }
  } catch (error) {
    return { ok: false, message: error instanceof LlmError ? error.message : '连接失败，请检查配置' }
  }
}
