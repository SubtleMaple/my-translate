import type { VocabSelection } from '@shared/types'
import { selectionKey } from './tokenize'
import type { ReadingDocument } from './readingPages'

/** 此范围是单词序号（含端点），与 IPC 的字符偏移区分。 */
export interface PhraseRange { start: number; end: number }

/** 预览、计数、提交共用按位置去重的目标，不合并不同位置的同形词/短语。 */
export function selectedEntries(index: ReadingDocument, words: Set<number>, ranges: PhraseRange[]): VocabSelection[] {
  const entries = new Map<string, VocabSelection>()
  if (!words.size && !ranges.length) return []
  for (const range of [...Array.from(words, (index) => ({ start: index, end: index })), ...ranges]) {
    const selection = index.select(range.start, range.end)
    if (selection) entries.set(selectionKey(selection), selection)
  }
  return [...entries.values()].sort((a, b) => a.start - b.start || a.end - b.end)
}
