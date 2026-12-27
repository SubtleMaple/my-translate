import { memo, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { indexWords } from '@shared/tokenize'
import type { TextRange, VocabEntry, WordSource } from '@shared/types'
import { ReadingScroll } from '@/components/ReadingScroll'
import { Button } from '@/components/ui/button'

function markSources(sources: WordSource[]) {
  // Two meanings may share the same sentence. Index each distinct text once
  // within this visible batch and discard the indexes once ranges are checked.
  const groups = new Map<string, number[]>()
  const rows = sources.map((source, index) => {
    if (source.context && source.selection) {
      const group = groups.get(source.context) ?? []
      group.push(index)
      groups.set(source.context, group)
    }
    return { source, range: null as TextRange | null }
  })
  for (const [context, indices] of groups) {
    const words = indexWords(context)
    for (const index of indices) {
      const source = sources[index]
      const range = words.fromOffsets(source.selection!)
      if (range?.text === source.original) rows[index].range = range
    }
  }
  return rows
}

const PAGE_SIZE = 6

export const VocabSources = memo(function VocabSources({ entry }: { entry: VocabEntry }) {
  const [requested, setRequested] = useState(0)
  const [open, setOpen] = useState(false)
  const { sources, contextSentence } = entry
  const pages = Math.ceil((sources?.length ?? 0) / PAGE_SIZE)
  const page = Math.max(0, Math.min(requested, pages - 1))
  const rows = useMemo(() => {
    const visible = sources?.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? []
    if (!open && visible.some(source => source.context?.length > 4096)) return []
    return markSources(visible)
  }, [sources, page, open])

  return <>
    {contextSentence && <ReadingScroll label="词条原句" className="max-h-40">
      <blockquote className="whitespace-pre-wrap border-l-2 border-primary/50 pl-3 text-sm italic leading-6 text-muted-foreground">
        {contextSentence}
      </blockquote>
    </ReadingScroll>}
    {!!sources?.length && <details className="group rounded-xl border bg-card px-3" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-[13px] font-medium text-primary">
        摘录来源 · {sources.length} 处
        <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" />
      </summary>
      {pages > 1 && <div className="caption flex flex-wrap items-center justify-between gap-1 border-t py-1">
        <Button variant="ghost" size="sm" className="px-1 text-xs" disabled={!page} onClick={() => setRequested(page - 1)}>上一组</Button>
        <span role="status">第 {page + 1} / {pages} 组</span>
        <Button variant="ghost" size="sm" className="px-1 text-xs" disabled={page === pages - 1} onClick={() => setRequested(page + 1)}>下一组</Button>
      </div>}
      <ReadingScroll label="摘录来源列表" page={page} className="max-h-[min(20rem,50vh)] border-t text-sm">
        <ol className="divide-y">
          {rows.map(({ source, range }, index) => {
            const position = page * PAGE_SIZE + index
            return <li key={position} className="space-y-1 py-3">
              <p className="font-medium">{source.original} → {source.word}</p>
              {source.explanation && <p className="caption">{source.explanation}</p>}
              {source.context && <ReadingScroll label={'第 ' + (position + 1) + ' 处原文'} className="max-h-[min(12rem,36vh)]">
                <p className="whitespace-pre-wrap leading-6">{range ? <>
                  {source.context.slice(0, range.start)}<mark className="rounded bg-primary/15 px-0.5 font-medium text-primary">{source.context.slice(range.start, range.end)}</mark>{source.context.slice(range.end)}
                </> : source.context}</p>
              </ReadingScroll>}
            </li>
          })}
        </ol>
      </ReadingScroll>
    </details>}
  </>
})
