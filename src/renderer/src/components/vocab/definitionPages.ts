const PAGE_LENGTH = 12_000

/** Keep unusually long imported definitions out of a single Markdown parse.
 * Prefer paragraph and line breaks, with an exact UTF-16-safe fallback.
 */
export function definitionPages(text: string): string[] {
  const pages: string[] = []
  let start = 0
  while (text.length - start > PAGE_LENGTH) {
    const window = text.slice(start, start + PAGE_LENGTH)
    const paragraph = window.lastIndexOf('\n\n')
    const line = window.lastIndexOf('\n')
    let length = paragraph > PAGE_LENGTH / 2 ? paragraph + 2 :
      line > PAGE_LENGTH / 2 ? line + 1 : PAGE_LENGTH
    if (/[\uD800-\uDBFF\r]/.test(window[length - 1])) length--
    pages.push(window.slice(0, length))
    start += length
  }
  pages.push(text.slice(start))
  return pages
}
