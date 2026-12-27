import { MAX_READING_LENGTH, type VocabSelection } from '../../shared/types'
import { indexWords, selectionKey } from '../../shared/tokenize'
import { readingHits } from '../db/readingRepo'
import { rows } from '../db/sql'

export function hasVocabWord(word: string): boolean {
  if (typeof word !== 'string' || word.length > 160) throw Error('词头无效')
  return rows('SELECT 1 FROM vocabulary WHERE word_lower=?', [word.trim().toLowerCase()]).length > 0
}

/** 只返回当前原文中确有位置证据的标记，不传输整本词库、详情、备注和其他原句。 */
export function getReadingMarks(context: string): VocabSelection[] {
  if (typeof context !== 'string' || context.length > MAX_READING_LENGTH) throw Error('请分段摘词')
  if (!context.trim()) return []
  const matches = readingHits(context)
  if (!matches.length) return []
  const index = indexWords(context)
  const marks = new Map<string, VocabSelection>()
  for (const evidence of matches) {
    const matched = index.fromOffsets(evidence)
    if (matched && matched.text === evidence.text) marks.set(selectionKey(matched), matched)
  }
  return [...marks.values()].sort((a, b) => a.start - b.start || a.end - b.end)
}
