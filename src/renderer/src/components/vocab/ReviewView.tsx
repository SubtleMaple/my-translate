import { useEffect, useRef } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { ReviewRating, ReviewSessionView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useReviewStore } from '@/stores/reviewStore'
import { ReviewSetup } from './ReviewSetup'
import { ReviewActions, ReviewQuestion } from './ReviewQuestion'
import { ReviewSummary } from './ReviewSummary'
import { VocabExportDialog } from './VocabExportDialog'

function handleShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
      event.altKey || event.shiftKey || document.querySelector('[role="dialog"],[role="listbox"]')) return
  const target = event.target instanceof HTMLElement ? event.target : null
  if (target?.closest('input,textarea,select,[contenteditable="true"],[role="combobox"]')) return

  const current = useReviewStore.getState()
  if (!current.visible || current.busy || current.session?.status !== 'active') return
  if (event.code === 'Space' && !current.session.answer && !target?.closest('button,summary')) {
    event.preventDefault()
    void current.reveal()
  } else if (current.session.answer && /^[1-4]$/.test(event.key)) {
    event.preventDefault()
    void current.rate(Number(event.key) as ReviewRating)
  }
}

function Progress({ session }: { session: ReviewSessionView }) {
  const { total, processed, summary } = session
  return <div className="flex shrink-0 items-center gap-3 text-xs tabular-nums text-muted-foreground">
    <span>初测 {processed} / {total}</span>
    <div role="progressbar" aria-label="初测进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={processed}
      className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/10">
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: (total ? processed / total * 100 : 0) + '%' }} />
    </div>
    <span>加练已评分 {summary.extraAnswered} 次</span>
  </div>
}

export function ReviewView() {
  const { session, busy, error, close, load } = useReviewStore()
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void load()
    const off = window.api.onVocabChanged(load)
    window.addEventListener('focus', load)
    window.addEventListener('keydown', handleShortcut)
    return () => {
      off()
      window.removeEventListener('focus', load)
      window.removeEventListener('keydown', handleShortcut)
    }
  }, [load])

  const revealed = !!session?.answer
  const question = session?.question?.id
  const status = session?.status
  useEffect(() => {
    if (!body.current) return
    body.current.scrollTop = 0
    // Do not leave the keyboard on Skip after moving to the next question.
    if (status && !document.querySelector('[role="dialog"]')) body.current.focus({ preventScroll: true })
  }, [question, revealed, status])

  return <div className="mx-auto flex h-full w-full min-w-0 max-w-3xl flex-col gap-2 overflow-y-auto p-2.5 sm:gap-4 sm:p-5">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-1">
      <h1 className="page-title">生词自测</h1>
      <div className="flex gap-1.5">
        <VocabExportDialog />
        <Button size="sm" variant="outline" title="退出并保留已保存进度" onClick={close}><ArrowLeft />退出自测</Button>
      </div>
    </header>
    {session?.question && <Progress session={session} />}

    <div ref={body} tabIndex={-1} className="min-h-24 flex-1 space-y-3 overflow-y-auto rounded-[14px] outline-none">
      {error && <div role="alert" className="flex flex-wrap items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>刷新</Button>
      </div>}
      {!session && <ReviewSetup />}
      {session?.question && <ReviewQuestion key={session.question.id} session={session} />}
      {session && session.status !== 'active' && <ReviewSummary session={session} />}
    </div>
    {session?.question && <ReviewActions session={session} />}
  </div>
}
