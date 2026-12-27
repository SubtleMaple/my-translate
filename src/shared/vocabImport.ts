import { selectionFromOffsets } from './tokenize'
import type { VocabEntry, WordSource } from './types'
import { IMPORT_MAX_BYTES, MAX_READING_LENGTH } from './types'

/** 唯一支持的输入是本应用导出的 v1 JSON。只取已知字段，不接收 SQL、文件路径或设置。 */
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
  return value as Record<string, unknown>
}

// 分卷工具的源文件可更大，但单项文本已超过迁入上限时，不能拆开或截断词条。
export class OversizedVocabText extends Error {}

// v1 导出的备注和模型文本没有单独长度限制，共享整份 JSON 的大小上限。
function text(value: unknown, max = IMPORT_MAX_BYTES) {
  if (typeof value === 'string' && value.length > IMPORT_MAX_BYTES) throw new OversizedVocabText()
  if (typeof value !== 'string' || value.length > max || /[\0\ud800-\udfff]/u.test(value)) throw Error()
  return value
}

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw Error()
  return value as number
}

function source(value: unknown): WordSource {
  const row = object(value)
  const context = text(row.context)
  const original = text(row.original, MAX_READING_LENGTH)
  const result: WordSource = {
    original, word: text(row.word, MAX_READING_LENGTH), context, explanation: text(row.explanation)
  }
  if (row.selection !== undefined) {
    const range = object(row.selection)
    const selection = { start: integer(range.start), end: integer(range.end) }
    if (selectionFromOffsets(context, selection)?.text !== original) throw Error()
    result.selection = selection
  }
  return result
}

export function validateVocabEntry(value: unknown): VocabEntry {
  const row = object(value)
  // 早期版本允许整段摘录。新摘词的 160 字符限制不能阻断已有短语的迁入。
  const word = text(row.word, MAX_READING_LENGTH)
  if (!word || word.trim() !== word || !/^[a-z]+(?:[ '\u2019\u2010-][a-z]+)*$/i.test(word)) throw Error()
  const { status } = row
  if (status !== 'pending' && status !== 'ready' && status !== 'failed') throw Error()
  if (!Array.isArray(row.sources)) throw Error()
  return {
    id: integer(row.id, 1), word, status, count: integer(row.count, 1, 2_147_483_647),
    sources: row.sources.map(source), contextSentence: text(row.contextSentence),
    pos: text(row.pos), phonetic: text(row.phonetic),
    brief: text(row.brief), detail: text(row.detail), note: text(row.note),
    failReason: text(row.failReason), createdAt: integer(row.createdAt, 0, 8_640_000_000_000_000),
    updatedAt: integer(row.updatedAt, 0, 8_640_000_000_000_000)
  }
}

/** 只校验公共文件头与总数。每个调用方先检查自身的文件大小，再逐条校验。 */
export function validateVocabDocument(value: unknown) {
  const doc = object(value)
  const offsets = object(doc.selectionOffsets)
  const application = object(doc.application)
  if (doc.schemaVersion !== 1 || application.name !== 'My Translate' ||
      doc.timestampUnit !== 'unix-milliseconds' || offsets.unit !== 'UTF-16 code units' ||
      offsets.startInclusive !== true || offsets.endExclusive !== true ||
      !Array.isArray(doc.entries) || doc.entryCount !== doc.entries.length) throw Error()
  return { version: application.version, exportedAt: doc.exportedAt, entries: doc.entries as unknown[] }
}

export function parseVocabExport(json: string): VocabEntry[] {
  if (json.length > IMPORT_MAX_BYTES || new TextEncoder().encode(json).length > IMPORT_MAX_BYTES) {
    throw Error('文件过大，请选择不超过 16 MiB 的 JSON 词库。')
  }
  let values: unknown[]
  try {
    values = validateVocabDocument(JSON.parse(json.replace(/^\uFEFF/, ''))).entries
  } catch {
    throw Error('请使用 My Translate 导出的 JSON 词库。格式或版本不匹配，未写入词条。')
  }
  return values.map((value, i) => {
    try { return validateVocabEntry(value) }
    catch { throw Error('第 ' + (i + 1) + ' 个词条格式或位置无效，未写入任何词条。') }
  })
}
