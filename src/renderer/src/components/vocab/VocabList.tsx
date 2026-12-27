import { useRef, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { VocabViewItem } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useVocabStore } from '@/stores/vocabStore'
import { VocabCard } from './VocabCard'

const PAGE_SIZE = 80

/** Keep variable-height Markdown and note editors out of a fixed-row virtualizer.
 * Every page is keyboard reachable and renders at most PAGE_SIZE summaries.
 */
export function VocabList({ entries }: { entries: VocabViewItem[] }) {
  const requested = useVocabStore(s => s.listPage)
  const root = useRef<HTMLDivElement>(null)
  const pages = Math.ceil(entries.length / PAGE_SIZE)
  const page = Math.min(requested, pages - 1)
  const start = page * PAGE_SIZE
  const items = entries.slice(start, start + PAGE_SIZE)

  function goTo(next: number) {
    useVocabStore.setState({ listPage: next, expandedId: null, scrollOffset: 0 })
    root.current?.scrollIntoView({ block: 'start' })
    root.current?.focus({ preventScroll: true })
  }

  function move(event: KeyboardEvent<HTMLUListElement>) {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.hasAttribute('data-word-toggle')) return
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-word-toggle]')
    const index = Array.from(buttons).indexOf(event.target)
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key]
    if (next === undefined || !buttons[next]) return
    event.preventDefault()
    buttons[next].focus({ preventScroll: true })
    buttons[next].scrollIntoView({ block: 'nearest' })
  }

  const pager = <div className="flex items-center justify-between gap-1 text-xs tabular-nums text-muted-foreground">
    <Button size="sm" variant="ghost" className="gap-1 px-2 text-xs" disabled={!page} onClick={() => goTo(page - 1)}>
      <ChevronLeft />上一页
    </Button>
    <span aria-live="polite">{start + 1}–{start + items.length} · 第 {page + 1} / {pages} 页</span>
    <Button size="sm" variant="ghost" className="gap-1 px-2 text-xs" disabled={page === pages - 1} onClick={() => goTo(page + 1)}>
      下一页<ChevronRight />
    </Button>
  </div>

  return <div ref={root} tabIndex={-1} className="space-y-2 outline-none">
    {pages > 1 && pager}
    <ul className="sheet divide-y" aria-label="生词列表" onKeyDown={move}>
      {items.map((entry, index) => <li key={entry.id} aria-posinset={start + index + 1} aria-setsize={entries.length}>
        <VocabCard entry={entry} />
      </li>)}
    </ul>
    {pages > 1 && pager}
  </div>
}
