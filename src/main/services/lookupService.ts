import { randomUUID } from 'node:crypto'
import type { VocabAddResult, WordLookup, WordSenseHint, WordSource } from '../../shared/types'
import { recordLookup } from '../db/recommendationRepo'
import { saveLookupEntry } from '../db/vocabRepo'
import { normalizeWords, validateWords } from '../llm/normalizeWord'
import { generateWordDetail } from '../llm/wordDetail'
import { modelSession } from './modelSession'

const RESULT_LIMIT = 30
const results = new Map<string, WordLookup>()
let active: { id: string; controller: AbortController } | undefined

export function abortLookup(id: string): void {
  if (!active || active.id !== id) return
  const request = active
  active = undefined
  request.controller.abort()
}

function remember(result: WordLookup): void {
  results.set(result.id, { ...result })
  if (results.size > RESULT_LIMIT) {
    const oldest = results.keys().next().value
    if (oldest !== undefined) results.delete(oldest)
  }
}

/** 单一查询页。发起下一段模型请求和消费候选前都要检查本次查询是否仍然有效。 */
export async function lookupWord(id: string, input: string, sense?: WordSenseHint): Promise<WordLookup> {
  const [word] = validateWords([input], true)
  if (typeof id !== 'string' || !id.trim() || id.length > 100 || active?.id === id) throw Error('查询标识无效')
  if (active) abortLookup(active.id)
  const controller = new AbortController()
  const { signal } = controller
  active = { id, controller }
  try {
    const { settings, revision } = modelSession()
    let source: WordSource
    if (sense) {
      source = { word, original: word, context: '', explanation: `推荐义项：${sense.pos} ${sense.meaning}` }
    } else {
      const [normalized] = await normalizeWords([word], '', settings, signal)
      if (signal.aborted) throw Error('查询已取消')
      if (revision !== modelSession().revision) throw Error('模型配置已变更，请重新查询。')
      source = normalized
    }

    const detail = await generateWordDetail(source.word, '', settings, signal, undefined, sense)
    if (signal.aborted) throw Error('查询已取消')
    const result: WordLookup = { ...source, ...detail, id: randomUUID() }
    recordLookup([word, source.word])
    remember(result)
    return result
  } finally {
    // 旧请求的 finally 不能清理同名的新请求。
    if (active?.controller === controller) active = undefined
  }
}

export function saveLookup(id: string): VocabAddResult {
  const result = results.get(id)
  if (!result) throw Error('查询结果已过期，请重新查询后收藏')
  const { word, original, context, explanation } = result
  return saveLookupEntry({ word, original, context, explanation }, { ...result, status: 'ready' })
}
