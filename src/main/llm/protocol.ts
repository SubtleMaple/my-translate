import type { ActiveLlm } from '../../shared/llm'
import type { ApiType } from '../../shared/types'
import { LlmError, type ModelRequest } from './transport'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

function endpoint(baseURL: string, type: ApiType): string {
  const base = baseURL.trim()
  try {
    const url = new URL(base)
    if (!/^https?:\/\//i.test(base) || /[\\\s?#]/.test(base) || url.username || url.password) throw Error()
    url.pathname = url.pathname.replace(/\/+$/, '') + (type === 'anthropic' ? '/messages' : '/chat/completions')
    return url.href
  } catch {
    throw new LlmError('请填写有效的 HTTP(S) Base URL，地址中不能包含账号、查询参数或片段')
  }
}

/** The same provider encoding is used for probes, JSON tasks and SSE. */
export function encodeChat(
  { type, config }: ActiveLlm,
  messages: ChatMessage[],
  stream: boolean,
  maxTokens?: number
): ModelRequest {
  const key = config.apiKey.trim()
  const model = config.model.trim()
  if (!key) throw new LlmError('尚未配置 API Key，请先到设置页填写')
  if (/[\x00-\x1f\x7f]/.test(key)) throw new LlmError('API Key 包含无效字符，请检查设置')
  if (!model) throw new LlmError('请先在设置页填写模型名称')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + key
  }
  const body = {
    model,
    messages,
    stream,
    max_tokens: maxTokens,
    system: undefined as string | undefined,
    ...(config.thinking === 'off' ? { thinking: { type: 'disabled' } } : {})
  }
  if (type === 'anthropic') {
    // Compatible gateways may require Bearer in addition to the native header.
    headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
    body.max_tokens = maxTokens ?? 4096
    body.system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n') || undefined
    body.messages = messages.filter(m => m.role !== 'system')
  }
  return { url: endpoint(config.baseURL, type), headers, body: JSON.stringify(body) }
}

function invalid(): never {
  throw new LlmError('模型响应格式异常，请检查 API 类型和模型名称')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function parsePayload(text: string): Record<string, unknown> {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { invalid() }
  const data = record(raw)
  if (data.error || data.type === 'error') throw new LlmError('模型服务返回错误，请检查配置或稍后重试')
  return data
}

// A successful HTTP status says nothing about completion of the generated text.
function checkStop(reason: unknown): void {
  if (reason == null || reason === 'stop' || reason === 'end_turn' || reason === 'stop_sequence') return
  if (reason === 'length' || reason === 'max_tokens' || reason === 'model_context_window_exceeded') {
    throw new LlmError('模型输出达到长度上限，结果不完整，请缩短原文或更换模型')
  }
  throw new LlmError('模型提前停止，结果不完整，请重试')
}

export function decodeCompletion(type: ApiType, json: string, probe: boolean): string {
  const data = parsePayload(json)
  let text = ''
  if (type === 'openai') {
    if (!Array.isArray(data.choices)) invalid()
    const first = record(data.choices[0])
    if (!probe) checkStop(first.finish_reason)
    const message = record(first.message)
    if (typeof message.content !== 'string') invalid()
    text = message.content
  } else {
    if (!Array.isArray(data.content) || !data.content.length) invalid()
    if (!probe) checkStop(data.stop_reason)
    // A small probe budget may be consumed entirely by thinking blocks.
    let recognized = false
    for (const value of data.content) {
      const block = record(value)
      if (block.type === 'text') {
        if (typeof block.text !== 'string') invalid()
        text += block.text
        recognized = true
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        recognized = true
      }
    }
    if (!recognized) invalid()
  }
  if (!probe && !text.trim()) throw new LlmError('模型没有返回正文，请检查思考模式或更换模型')
  return text
}

export interface StreamPart {
  text?: string
  done?: boolean
}

export function decodeEvent(type: ApiType, event: string, payload: string): StreamPart {
  if (event === 'error') throw new LlmError('模型服务中断了响应，请重试')
  if (!payload || (event === 'ping' && payload === 'ping')) return {}
  if (payload === '[DONE]') return { done: true }
  const data = parsePayload(payload)
  if (type === 'openai') {
    // Usage reports, pings and prompt-filter metadata do not contain text.
    if (!Array.isArray(data.choices) || !data.choices.length) return {}
    const first = record(data.choices[0])
    const content = first.delta == null ? undefined : record(first.delta).content
    if (content != null && typeof content !== 'string') invalid()
    checkStop(first.finish_reason)
    return { text: content ?? undefined, done: first.finish_reason === 'stop' }
  }
  switch (data.type ?? event) {
    case 'message_stop':
      return { done: true }
    case 'message_delta':
      checkStop(record(data.delta).stop_reason)
      return {}
    case 'content_block_start':
    case 'content_block_delta': {
      const block = record(data.content_block ?? data.delta)
      if (block.type !== 'text' && block.type !== 'text_delta') return {}
      if (typeof block.text !== 'string') invalid()
      return { text: block.text }
    }
    default:
      return {}
  }
}
