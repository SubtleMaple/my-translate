import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, BookOpen, Clock3, Loader2, RefreshCw } from 'lucide-react'
import type { StudySnapshot } from '@shared/types'
import { useUiStore } from '@/stores/uiStore'
import { useReviewStore } from '@/stores/reviewStore'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Activity, StageChart, Schedule } from './StudyCharts'

function useStudySnapshot() {
  const [snapshot, setSnapshot] = useState<StudySnapshot | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')
  const current = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++current.current
    setStatus('loading')
    try {
      const result = await window.api.studySnapshot()
      if (current.current !== id) return
      setSnapshot(result)
      setStatus('ok')
    } catch {
      if (current.current === id) setStatus('error')
    }
  }, [])
  useEffect(() => {
    void refresh()
    const unbind = [window.api.onReviewChanged(refresh), window.api.onVocabChanged(refresh)]
    const resume = () => { if (!document.hidden && !document.hasFocus()) void refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', resume)
    return () => {
      current.current++
      unbind.forEach(off => off())
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refresh])
  useEffect(() => {
    if (!snapshot || status !== 'ok') return
    const timer = setTimeout(() => {
      if (!document.hidden) void refresh()
    }, Math.max(1000, snapshot.nextChangeAt - Date.now() + 50))
    return () => clearTimeout(timer)
  }, [snapshot, status, refresh])
  return { snapshot, status, refresh }
}

function StudyPrompt({ data }: { data: StudySnapshot }) {
  const active = useReviewStore(s => s.visible && s.session?.status === 'active')
  const total = Object.values(data.stages).reduce((a, b) => a + b, 0)
  const canStart = active || data.eligible > 0
  function open() {
    if (canStart && !active) {
      const review = useReviewStore.getState()
      review.configure({ mode: data.dueNow || data.fresh ? 'smart' : 'random' })
      review.open()
    }
    useUiStore.getState().setView(canStart || total ? 'vocab' : 'translate')
  }

  return <section className="sheet flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
    <div>
      <h2 className="mb-1 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground"><Clock3 className="size-4" />现在到期</h2>
      <div className="flex flex-wrap items-baseline gap-2">
        <strong className="text-4xl font-semibold tabular-nums tracking-tight text-primary">{data.dueNow}</strong>
        <span className="text-sm">词</span>
        <span className="ml-1 border-l pl-3 text-[13px] text-muted-foreground">另有 {data.fresh} 词可初测</span>
      </div>
    </div>
    <Button size="sm" onClick={open}>
      {canStart ? active ? '继续自测' : '开始自测' : total ? '查看生词本' : '去摘词'}
      {canStart ? <ArrowRight /> : <BookOpen />}
    </Button>
    {!canStart && <p className="caption w-full">{total ? '释义准备好后就能开始自测。' : '翻译时摘录单词或短语，第一次自测后会生成复习安排。'}</p>}
  </section>
}

export function StudyView() {
  const { snapshot, status, refresh } = useStudySnapshot()
  return <div className="page-shell max-w-5xl tabular-nums">
    <div className="flex items-center justify-between">
      <h1 className="page-title">学习概览</h1>
      <button className="caption flex min-h-8 items-center gap-1.5 rounded-md px-2 hover:bg-accent" aria-label="更新学习概览"
        disabled={status === 'loading'} onClick={() => void refresh()}>
        {snapshot && new Date(snapshot.evaluatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        <RefreshCw className={cn('size-3.5', status === 'loading' && 'animate-spin')} />
      </button>
    </div>
    {status === 'loading' && !snapshot && <Loader2 role="status" aria-label="正在读取学习记录" className="mx-auto size-6 animate-spin" />}
    {status === 'error' && <p role="alert" className="text-sm text-destructive">无法更新学习记录。<button className="underline" onClick={() => void refresh()}>重试</button></p>}
    {snapshot && <>
      <StudyPrompt data={snapshot} />
      <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
        <Schedule data={snapshot} />
        <StageChart stages={snapshot.stages} />
        <Activity days={snapshot.history} />
      </div>
    </>}
  </div>
}
