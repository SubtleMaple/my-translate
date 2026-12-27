import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { DictionaryText } from '@/components/DictionaryText'
import { ReadingScroll } from '@/components/ReadingScroll'
import { Button } from '@/components/ui/button'
import { definitionPages } from './definitionPages'

export function VocabDefinition({ text }: { text: string }) {
  const pages = useMemo(() => definitionPages(text), [text])
  const [requested, setRequested] = useState(0)
  const page = Math.min(requested, pages.length - 1)
  if (pages.length === 1) return <DictionaryText text={text} />

  return <section aria-label="完整释义" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-1 rounded-xl bg-muted/50">
      <Button size="sm" variant="ghost" className="gap-0 px-2 text-xs" disabled={!page}
        onClick={() => setRequested(page - 1)}><ChevronLeft />上一段</Button>
      <span role="status" className="caption tabular-nums">长释义 {page + 1} / {pages.length}</span>
      <Button size="sm" variant="ghost" className="gap-0 px-2 text-xs" disabled={page === pages.length - 1}
        onClick={() => setRequested(page + 1)}>下一段<ChevronRight /></Button>
    </div>
    <ReadingScroll label="释义正文" page={page} className="max-h-[clamp(10rem,48vh,26rem)]">
      <DictionaryText text={pages[page]} />
    </ReadingScroll>
  </section>
}
