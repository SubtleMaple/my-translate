import { detectInjection } from '../../shared/injection'
import { MAX_READING_LENGTH, type LlmSettings } from '../../shared/types'
import { LlmError, streamCompletion } from './client'
import { TRANSLATE_SYSTEM_PROMPT, wrapTranslatableText } from './prompts'

export interface TranslateEmitter {
  chunk: (delta: string) => void
  done: (fullText: string) => void
  error: (message: string) => void
}

const active = new Map<string, AbortController>()

export function abortTranslate(requestId: string): void {
  active.get(requestId)?.abort()
}

export async function runTranslate(
  requestId: string,
  text: string,
  settings: LlmSettings,
  emit: TranslateEmitter
): Promise<void> {
  if (typeof requestId !== 'string' || !requestId || requestId.length > 100) {
    emit.error('翻译请求标识无效，请重试')
    return
  }
  // A replay cannot replace the controller of an already paid request.
  if (active.has(requestId)) return
  const controller = new AbortController()
  active.set(requestId, controller)
  try {
    if (typeof text !== 'string' || !text.trim()) throw new LlmError('请输入要翻译的内容')
    if (text.length > MAX_READING_LENGTH) throw new LlmError('原文过长，请分段翻译')
    // Repeat L1 at the service boundary even when a caller bypasses the UI.
    if (detectInjection(text).blocked) throw new LlmError('检测到疑似提示词注入，已拒绝翻译')
    const output = await streamCompletion(settings, [
      { role: 'system', content: TRANSLATE_SYSTEM_PROMPT },
      { role: 'user', content: wrapTranslatableText(text) }
    ], { signal: controller.signal, timeoutMs: 120_000 }, emit.chunk)
    if (!controller.signal.aborted) emit.done(output)
  } catch (error) {
    if (!controller.signal.aborted) {
      emit.error(error instanceof LlmError ? error.message : '翻译失败，请重试')
    }
  } finally {
    active.delete(requestId)
  }
}
