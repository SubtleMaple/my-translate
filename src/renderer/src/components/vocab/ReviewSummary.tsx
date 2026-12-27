import { CheckCircle2, RotateCcw } from 'lucide-react'
import type { ReviewSessionView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useReviewStore } from '@/stores/reviewStore'
import { cn } from '@/lib/utils'
import { RATINGS } from './ReviewQuestion'

export function ReviewSummary({ session }: { session: ReviewSessionView }) {
  const { busy, undo, setup, close } = useReviewStore()
  const { summary, canUndo } = session
  const { firstRated, firstRatings } = summary
  const remembered = firstRated - firstRatings[1]

  return <section aria-label="自测总结" className="sheet mx-auto max-w-xl space-y-4 p-4 sm:space-y-5 sm:p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold">
      <CheckCircle2 className="size-5 text-primary" />{session.status === 'completed' ? '本轮完成' : '本轮已结束'}
    </h2>

    {firstRated > 0 ? <>
      <div className="space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          首次自评记得 <span className="text-2xl font-semibold tabular-nums text-primary">{remembered} / {firstRated}</span> 个词
        </p>
        <p className="caption">包含费力想起的词，加练不计入首次自评。</p>
      </div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {RATINGS.map(item => firstRatings[item.value] > 0 && (
          <span key={item.value} className={cn('bg-current', item.color)} style={{ flex: firstRatings[item.value] }} />
        ))}
      </div>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-[13px] sm:grid-cols-4">
        {RATINGS.map(({ value, label, color }) => (
          <div key={value} className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-1.5"><span aria-hidden className={cn('size-2 rounded-full bg-current', color)} />{label}</dt>
            <dd className="font-semibold tabular-nums">{firstRatings[value]}</dd>
          </div>
        ))}
      </dl>
    </> : <p className="text-sm">本轮没有首次自评，未作答的词不计分。</p>}

    <div className="caption space-y-1 border-t pt-3">
      <p>跳过 {summary.skipped} 次 · 加练评分 {summary.extraAnswered} 次 · 不可用词条 {summary.unavailable} 个</p>
      {summary.deferred > 0 && <p className="text-primary">{summary.deferred} 个词已安排稍后再测，本轮无需等待。</p>}
    </div>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy} onClick={setup}>再来一轮</Button>
      <Button size="sm" variant="outline" disabled={busy || !canUndo} onClick={() => void undo()}><RotateCcw />撤销上一题</Button>
      <Button size="sm" variant="ghost" onClick={close}>返回生词本</Button>
    </div>

    {!!summary.needsWork.length && <div>
      <h3 className="section-title">仍需巩固</h3>
      <ul className="divide-y">
        {summary.needsWork.map(item => <li key={item.entryId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
          <span lang="en" className="word-headword font-semibold [overflow-wrap:anywhere]">{item.word}</span>
          <span className="caption">下次 {new Date(item.dueAt).toLocaleString()}</span>
        </li>)}
      </ul>
    </div>}
  </section>
}
