import { randomUUID } from 'node:crypto'
import { IMPORT_CHUNK_CHARS, IMPORT_MAX_BYTES, type ImportChunk, type ImportReceipt, type ImportSummary, type VocabEntry } from '../../shared/types'
import { parseVocabExport } from '../../shared/vocabImport'
import { collectedWords, insertImportedEntries } from '../db/importRepo'

const EXPIRY = 10 * 60_000
type Upload = {
  token: string
  offset: number
  parts: string[]
  plan?: { entries: VocabEntry[]; summary: ImportSummary }
}

function plan(entries: VocabEntry[], total: number) {
  const known = collectedWords()
  const additions = entries.filter(({ word }) => {
    const key = word.toLowerCase()
    if (known.has(key)) return false
    known.add(key)
    return true
  })
  const summary: ImportSummary = {
    total, skipped: total - additions.length, inserted: additions.length,
    examples: additions.slice(0, 4).map(({ word }) => word.length > 48 ? word.slice(0, 47) + '…' : word),
    paused: additions.filter(entry => entry.status === 'pending').length
  }
  return { entries: additions, summary }
}

/** 一个窗口至多一份短期预览。校验和写入在服务端完成，确认时只接收令牌。 */
export function createVocabImporter() {
  let active: Upload | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined

  function reset() {
    clearTimeout(expiry)
    active = undefined
  }
  function find(token?: string) {
    if (!active || active.token !== token) throw Error('导入预览已失效，请重新选择文件。')
    return active
  }

  function stage(chunk: ImportChunk): ImportReceipt {
    if (!chunk || typeof chunk.text !== 'string' || !chunk.text || chunk.text.length > IMPORT_CHUNK_CHARS ||
        typeof chunk.final !== 'boolean' || !Number.isSafeInteger(chunk.offset) || chunk.offset < 0) throw Error('导入数据块无效')
    const first = chunk.token === undefined && chunk.offset === 0
    if (first) {
      reset()
      active = { token: randomUUID(), offset: 0, parts: [] }
    }
    const file = find(first ? active?.token : chunk.token)
    if (file.plan || file.offset !== chunk.offset) throw Error('导入顺序错误，请重新选择文件。')
    try {
      if (file.offset + chunk.text.length > IMPORT_MAX_BYTES) throw Error('文件过大，请选择不超过 16 MiB 的词库。')
      file.parts.push(chunk.text)
      file.offset += chunk.text.length
      if (chunk.final) {
        const entries = parseVocabExport(file.parts.join(''))
        file.parts = []
        file.plan = plan(entries, entries.length)
      }
      clearTimeout(expiry)
      expiry = setTimeout(reset, EXPIRY)
      return { token: file.token, offset: file.offset, preview: file.plan?.summary ?? null }
    } catch (error) {
      reset()
      throw error
    }
  }

  function finish(token: string, commit: boolean): ImportSummary | null {
    const file = find(token)
    if (typeof commit !== 'boolean') throw Error('导入操作无效')
    if (!commit) { reset(); return null }
    if (!file.plan) throw Error('文件尚未读取完成')
    // 期间本地可能收藏或删除了单词。只允许预览中已明确同意的新增项，且再次排除冲突。
    const { entries, summary } = plan(file.plan.entries, file.plan.summary.total)
    insertImportedEntries(entries)
    reset()
    return summary
  }

  return { stage, finish }
}
