import type { Database, SqlValue } from 'sql.js'
import type { VocabSelection, WordSource } from '../../shared/types'
import { getDb } from './database'
import { ReadingIndex } from './readingIndex'
import { isInTransaction, visitRows } from './sql'

const indexes = new WeakMap<Database, ReadingIndex>()

/** 不让 JSON 解析异常把原文片段带到日志或界面。 */
export function parseSources(raw: SqlValue): WordSource[] {
  try {
    const data = JSON.parse(String(raw || '[]'))
    if (Array.isArray(data)) return data
  } catch { /* 使用固定错误信息。 */ }
  throw Error('词条来源数据异常，原记录已保留')
}

export function invalidateReadingIndex(): void {
  indexes.delete(getDb())
}

/** 只在写入成功后调用。若外层事务仍可能回滚，直接丢弃快照。 */
function committedIndex(): ReadingIndex | undefined {
  if (!isInTransaction()) return indexes.get(getDb())
  invalidateReadingIndex()
}

export function appendReadingSources(id: number, sources: WordSource[]): void {
  committedIndex()?.append(id, sources)
}

export function removeReadingSources(id: number): void {
  committedIndex()?.remove(id)
}

/** 首查流式建索引并同时匹配。除最近一次多位置命中外，不缓存原文正文。 */
export function readingHits(context: string): readonly VocabSelection[] {
  const db = getDb()
  const temporary = isInTransaction()
  const index = temporary ? undefined : indexes.get(db)
  const recent = index?.recent(context)
  if (recent) return recent
  const hits: VocabSelection[] = []
  const building = !temporary && !index ? new ReadingIndex() : undefined

  function inspect([id, raw]: SqlValue[]): void {
    for (const source of parseSources(raw)) {
      const range = source?.selection
      if (!range || typeof source.context !== 'string' || typeof source.original !== 'string') continue
      if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
          range.start < 0 || range.end <= range.start || range.end > source.context.length) continue
      building?.add(Number(id), source.context)
      if (source.context === context) hits.push({ text: source.original, start: range.start, end: range.end })
    }
  }

  const select = 'SELECT id, sources FROM vocabulary'
  if (!index) {
    visitRows(select + ' ORDER BY id', [], inspect)
    // 全部解析成功后才发布，异常不能留下半份索引。
    if (building) indexes.set(db, building)
  } else {
    const { ids, range } = index.candidates(context)
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500)
      visitRows(select + ' WHERE id IN (' + batch.map(() => '?').join(',') + ')', batch, inspect)
    }
    if (range) visitRows(select + ' WHERE id BETWEEN ? AND ?', [range.from, range.to], inspect)
  }
  const current = index ?? building
  current?.remember(context, hits)
  return hits
}
