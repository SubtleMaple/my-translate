import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, List, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useRecommendationStore } from '@/stores/recommendationStore'
import { CorpusReviewProgress } from './CorpusReviewProgress'

const PAGE_SIZE = 40

export function CorpusPreview() {
  const {
    page, busy, importing, reviewing, pausing, error, removeCorpusWord, removeCorpusWords, reviewCorpusWords
  } = useRecommendationStore()
  const [pageIndex, setPageIndex] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const scroller = useRef<HTMLDivElement>(null)
  const preview = page?.corpusPreview
  const all = useMemo(() => preview ? [...preview.batch, ...preview.pending] : [], [preview])
  const total = all.length
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const index = Math.min(pageIndex, pages - 1)
  const start = index * PAGE_SIZE
  const words = all.slice(start, start + PAGE_SIZE)
  const checked = all.filter(word => selected.has(word))
  const targets = checked.length ? checked : all
  const locked = busy || importing

  useEffect(() => {
    // Keep selections across pages, but never reselect an item that disappeared.
    const live = new Set(all)
    setSelected(old => [...old].every(word => live.has(word)) ? old : new Set([...old].filter(word => live.has(word))))
  }, [all])

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [index, reviewing, error])

  if (!page || !preview) return null

  function toggle(word: string) {
    setSelected(old => {
      const next = new Set(old)
      if (!next.delete(word)) next.add(word)
      return next
    })
  }

  return <Dialog onOpenChange={open => {
    if (open) {
      setPageIndex(0)
      setSelected(new Set())
    }
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" aria-label="预览语料词" className="gap-1.5 px-1.5 text-[13px] text-primary">
        <List />预览语料词（{total}）
      </Button>
    </DialogTrigger>
    <DialogContent className="flex max-h-[calc(100vh-1.5rem)] flex-col gap-0 bg-card p-0"
      onOpenAutoFocus={event => {
        event.preventDefault()
        scroller.current?.focus()
      }}>
      <DialogHeader className="shrink-0 border-b p-3 pr-10 text-left sm:px-5 sm:py-4">
        <DialogTitle>语料候选词</DialogTitle>
        <DialogDescription className="text-xs">本批待看 {preview.batch.length} 个 · 等待组批 {preview.pending.length} 个</DialogDescription>
      </DialogHeader>

      <div ref={scroller} tabIndex={-1} className="min-h-20 max-h-[55vh] overflow-y-auto overscroll-contain px-3 outline-none sm:px-5">
        {(page.corpusProgress || page.corpusNotice || error) && <div className="space-y-2 py-2">
          <CorpusReviewProgress />
          {page.corpusNotice && <p role="status" className="caption">{page.corpusNotice}</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>}
        {total ? <ul className="divide-y">
          {words.map((word, i) => <li key={word} className="flex min-w-0 items-center gap-2">
            <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5">
              <input type="checkbox" aria-label={'选择 ' + word} className="size-4 shrink-0 accent-primary"
                checked={selected.has(word)} onChange={() => toggle(word)} />
              <span className="word-headword min-w-0 flex-1 break-all text-lg" lang="en">{word}</span>
              <span className="caption shrink-0">{start + i < preview.batch.length ? '本批待看' : '等待组批'}</span>
            </label>
            <Button size="icon" variant="ghost" disabled={locked} aria-label={'删除语料词 ' + word}
              title={'删除 ' + word} className="shrink-0 text-muted-foreground hover:text-destructive"
              onClick={() => void removeCorpusWord(word)}><Trash2 /></Button>
          </li>)}
        </ul> : <p className="py-6 text-center text-sm text-muted-foreground">暂无待推荐的语料词。</p>}
      </div>

      {total > 0 && <div className="shrink-0 space-y-2 border-t px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" aria-label="全选所有页" className="size-4 accent-primary" checked={checked.length === total}
              ref={el => { if (el) el.indeterminate = checked.length > 0 && checked.length < total }}
              onChange={e => setSelected(e.target.checked ? new Set(all) : new Set())} />
            全选所有页
          </label>
          {pages > 1 && <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" disabled={!index} onClick={() => setPageIndex(index - 1)}>
              <ChevronLeft /><span className="sr-only">上一页</span>
            </Button>
            <select aria-label="跳转到语料页" className="h-9 rounded-md border bg-card px-1 text-xs tabular-nums"
              value={index} onChange={event => setPageIndex(Number(event.target.value))}>
              {Array.from({ length: pages }, (_, number) =>
                <option key={number} value={number}>{number + 1} / {pages}</option>)}
            </select>
            <Button size="icon" variant="ghost" disabled={index + 1 >= pages} onClick={() => setPageIndex(index + 1)}>
              <ChevronRight /><span className="sr-only">下一页</span>
            </Button>
          </div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="flex-1 gap-1 px-2 text-xs text-primary"
            disabled={locked || reviewing || pausing || !!page.corpusProgress || !page.canGenerate}
            onClick={() => void reviewCorpusWords(targets)}>
            <Sparkles />AI 精筛{checked.length ? '所选' : '全部'}（{targets.length}）
          </Button>
          <Button variant="outline" className="flex-1 px-2 text-xs text-destructive hover:text-destructive"
            disabled={locked || !checked.length} onClick={() => void removeCorpusWords(checked)}>
            删除所选（{checked.length}）
          </Button>
        </div>
        <p className="caption">
          {page.canGenerate ? '精筛仅发送词表和目标难度，每批最多 40 词，按模型用量计费。' : '使用 AI 精筛前，请先配置模型。'}
        </p>
      </div>}
    </DialogContent>
  </Dialog>
}
