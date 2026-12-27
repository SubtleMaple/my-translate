import { selectWords, tokenize, type Token, type WordToken } from '@shared/tokenize'

export const WORDS_PER_PAGE = 180

/** 保留所有标点和换行，跨段选择仍以全文词序号和 UTF-16 范围为准。 */
export function readingPages(text: string) {
  const pages: Token[][] = [[]]
  const positions = new Map<number, number>()
  const words: WordToken[] = []
  for (const token of tokenize(text)) {
    if (token.type === 'word') {
      if (words.length && words.length % WORDS_PER_PAGE === 0) pages.push([])
      positions.set(token.start, words.length)
      words.push(token)
    }
    pages[pages.length - 1].push(token)
  }
  return { pages, positions, count: words.length, select: (start: number, end = start) => selectWords(words, start, end) }
}

export type ReadingDocument = ReturnType<typeof readingPages>
