import type { VocabEntry } from '../../shared/types'
import { getDb } from './database'
import { invalidateReadingIndex } from './readingRepo'
import { rows, transaction } from './sql'

export function collectedWords(): Set<string> {
  return new Set(rows('SELECT word_lower FROM vocabulary').map(([word]) => String(word)))
}

/** 只允许追加。旧主键与本机复习记录无关，使用本机自增 ID。 */
export function insertImportedEntries(entries: VocabEntry[]) {
  if (!entries.length) return
  transaction(() => {
    const insert = getDb().prepare(`INSERT INTO vocabulary
      (word, word_lower, phonetic, pos, brief, detail, note, status, fail_reason, context_sentence,
       count, created_at, updated_at, sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    try {
      for (const entry of entries) {
        // 不让旧文件的 pending 在下一次启动时自动触发付费任务。
        const paused = entry.status === 'pending'
        insert.run([
          entry.word, entry.word.toLowerCase(), entry.phonetic, entry.pos, entry.brief,
          entry.detail, entry.note, paused ? 'failed' : entry.status,
          paused ? '导入前尚未生成。需要时请手动重新生成。' : entry.failReason,
          entry.contextSentence, entry.count, entry.createdAt, entry.updatedAt, JSON.stringify(entry.sources)
        ])
      }
    } finally { insert.free() }
  })
  // 批量导入后首次查询时再生成快照，不在导入事务内重新扫描或缓存未提交数据。
  invalidateReadingIndex()
}
