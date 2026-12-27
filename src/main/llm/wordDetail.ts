import { MAX_READING_LENGTH, type LlmSettings, type VocabSelection, type WordSenseHint } from '../../shared/types'
import { selectionFromOffsets } from '../../shared/tokenize'
import { getActiveLlm } from '../../shared/llm'
import { detectInjection } from '../../shared/injection'
import { chatCompletion, LlmError } from './client'
import { buildDetailSystemPrompt, buildDetailUserPrompt } from './prompts'

// A response can be valid protocol JSON yet unsuitable for storage or Markdown.
// Keep ample room for examples and bilingual explanations from either provider.
const MAX_DETAIL_CHARS = 64 * 1024

export interface DetailFields {
  phonetic: string
  pos: string
  brief: string
  usage: string
  examples: { en: string; zh: string }[]
  synonyms: string[]
  antonyms: string[]
  memory: string
}

export const EMPTY_DETAIL: DetailFields = {
  phonetic: '',
  pos: '',
  brief: '',
  usage: '',
  examples: [],
  synonyms: [],
  antonyms: [],
  memory: ''
}

/** 截取首个 { 至末个 }，模型常见输出（```json 代码块 / 前后解释文字）均可容错 */
export function extractJsonObject(text: string): string | null {
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first < 0 || last < first) return null
  return text.slice(first, last + 1)
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim() : ''
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map(asString).filter(Boolean)
}

function asExamples(v: unknown): { en: string; zh: string }[] {
  if (!Array.isArray(v)) return []
  const out: { en: string; zh: string }[] = []
  for (const item of v) {
    if (typeof item !== 'object' || item === null) continue
    const o = item as Record<string, unknown>
    const en = asString(o.en)
    if (!en) continue
    out.push({ en, zh: asString(o.zh) })
  }
  return out
}

/**
 * 容错解析：提取 JSON 对象 → parse → 逐字段兜底
 * 任何失败路径都返回字段为空的 DetailFields（不抛异常）
 */
export function parseDetailJson(content: string): DetailFields {
  if (content.length > MAX_DETAIL_CHARS) return EMPTY_DETAIL
  const raw = extractJsonObject(content)
  if (!raw) return EMPTY_DETAIL
  let obj: unknown
  try {
    obj = JSON.parse(raw)
  } catch {
    return EMPTY_DETAIL
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return EMPTY_DETAIL
  const o = obj as Record<string, unknown>
  return {
    phonetic: asString(o.phonetic),
    pos: asString(o.pos),
    brief: asString(o.brief),
    usage: asString(o.usage),
    examples: asExamples(o.examples),
    synonyms: asStringArray(o.synonyms),
    antonyms: asStringArray(o.antonyms),
    memory: asString(o.memory)
  }
}

/** 是否有任何有效内容（全空视为解析彻底失败） */
export function hasAnyContent(f: DetailFields): boolean {
  return Boolean(
    f.phonetic ||
      f.pos ||
      f.brief ||
      f.usage ||
      f.examples.length > 0 ||
      f.synonyms.length > 0 ||
      f.antonyms.length > 0 ||
      f.memory
  )
}

/** 组装固定 Markdown 模板（与需求「生词详情自动生成」格式逐节对应） */
export function buildDetailMarkdown(f: DetailFields): string {
  const lines: string[] = []
  lines.push('### 基本信息')
  lines.push(`- 音标：${f.phonetic || '—'}`)
  lines.push(`- 词性：${f.pos || '—'}`)
  lines.push(`- 中文释义：${f.brief || '—'}`)
  lines.push('')
  lines.push('### 详细用法')
  lines.push(f.usage || '—')
  lines.push('')
  lines.push('### 例句')
  if (f.examples.length === 0) {
    lines.push('—')
  } else {
    f.examples.forEach((ex, i) => {
      lines.push(`${i + 1}. ${ex.en}（${ex.zh}）`)
    })
  }
  lines.push('')
  lines.push('### 近义词 / 反义词')
  lines.push(`- 近义：${f.synonyms.length > 0 ? f.synonyms.join('；') : '—'}`)
  lines.push(`- 反义：${f.antonyms.length > 0 ? f.antonyms.join('；') : '—'}`)
  lines.push('')
  lines.push('### 记忆提示 / 易混淆点')
  lines.push(f.memory || '—')
  return lines.join('\n')
}

export interface GeneratedDetail {
  phonetic: string
  pos: string
  brief: string
  detail: string
}

function detailPrompt(word: string, context: string, selection?: VocabSelection, sense?: WordSenseHint): string {
  // The original source stays in the repository. Filter the outgoing copy,
  // including any focus snippets and model-suggested sense.
  const safeContext = context.length <= MAX_READING_LENGTH && !detectInjection(context).blocked ? context : ''
  const matched = safeContext && selection ? selectionFromOffsets(safeContext, selection) : null
  const safeSelection = matched && matched.text === selection?.text ? matched : undefined
  const safeSense = sense && !detectInjection(JSON.stringify(sense)).blocked ? sense : undefined
  return buildDetailUserPrompt(word, safeContext, safeSelection, safeSense)
}

export async function generateWordDetail(
  word: string,
  contextSentence: string,
  settings: LlmSettings,
  signal?: AbortSignal,
  selection?: VocabSelection,
  sense?: WordSenseHint
): Promise<GeneratedDetail> {
  // anthropic 思考型模型需预留 thinking 预算，max_tokens 加大
  const maxTokens = getActiveLlm(settings).type === 'anthropic' ? 2000 : 800
  const content = await chatCompletion(
    settings,
    [
      { role: 'system', content: buildDetailSystemPrompt() },
      { role: 'user', content: detailPrompt(word, contextSentence, selection, sense) }
    ],
    { maxTokens, timeoutMs: 60_000, signal }
  )

  const fields = parseDetailJson(content)
  if (!hasAnyContent(fields)) {
    throw new LlmError('模型返回内容无法解析，请重新生成')
  }
  return {
    phonetic: fields.phonetic,
    pos: fields.pos,
    brief: fields.brief,
    detail: buildDetailMarkdown(fields)
  }
}
