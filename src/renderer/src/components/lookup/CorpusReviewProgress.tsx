import { useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useRecommendationStore } from '@/stores/recommendationStore'

export function CorpusReviewProgress() {
  const { page, busy, importing, reviewing, pausing, reviewError, pauseReview, continueReview, discardReview } = useRecommendationStore()
  const [confirmId, setConfirmId] = useState('')
  const progress = page?.corpusProgress
  if (!progress) return null
  const { id, total, done, skipped } = progress
  const finalizing = done === total
  const locked = busy || importing
  const status = pausing ? '正在暂停' : reviewing ? '正在精筛' : finalizing ? '待应用精筛结果' : '精筛已暂停'

  return <div className="space-y-2 rounded-xl border bg-primary/5 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums" role="status">
      <span className="font-medium">{status} · 已审 {done} / {total} 词</span>
      <span className="text-muted-foreground">{Math.ceil(done / 40)} / {Math.ceil(total / 40)} 批</span>
    </div>
    <progress aria-label="语料精筛进度" value={done} max={total}
      className="block h-2 w-full appearance-none overflow-hidden rounded-full bg-border accent-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary" />
    {Boolean(skipped) && <p className="caption">已跳过 {skipped} 词</p>}
    {reviewError && <p role="alert" className="break-words text-xs leading-5 text-destructive">{reviewError}</p>}
    {reviewing ? <Button size="sm" variant="outline" onClick={() => void pauseReview()}><Pause />暂停精筛</Button> :
      !pausing && <div className="flex flex-wrap gap-2">
        {confirmId === id ? <>
          <p className="caption w-full">放弃将清除本次进度，现有语料词会保留。</p>
          <Button size="sm" variant="outline" onClick={() => setConfirmId('')}>保留任务</Button>
          <Button size="sm" variant="destructive" disabled={locked} onClick={() => void discardReview()}>确认放弃</Button>
        </> : <>
          <Button size="sm" disabled={locked || (!finalizing && !page?.canGenerate)} onClick={() => void continueReview()}>
            <Play />继续精筛
          </Button>
          <Button size="sm" variant="ghost" disabled={locked} onClick={() => setConfirmId(id)}>放弃任务</Button>
        </>}
      </div>}
  </div>
}
