import { LEARNING_LABELS, riskLabel } from '@shared/learning'
import type { LearningSummary } from '@shared/types'

const date = (time: number | null) => time === null ? '—' : new Date(time).toLocaleString([], {
  year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
})

export function LearningBadge({ learning }: { learning: LearningSummary }) {
  return <span data-learning-stage={learning.stage} className="learning-ink flex shrink-0 items-center gap-1.5 text-xs font-medium leading-6">
    <span aria-hidden className="size-1.5 rounded-full bg-current" />
    {learning.unavailable ? '记录暂不可用' : LEARNING_LABELS[learning.stage]}
  </span>
}

function Stability({ days }: { days: number | null }) {
  if (days === null) return <>暂无估计</>
  return <>{days < 0.1 ? '少于 0.1' : '约 ' + Number(days.toFixed(1))} 天</>
}

export function LearningInfo({ learning }: { learning: LearningSummary }) {
  if (!learning.hasReview || learning.unavailable) {
    return <p className="caption rounded-xl bg-muted/60 px-3 py-2.5">
      {learning.unavailable ? '学习记录暂不可用，无法估计熟悉度和风险。' : '还没有自测记录。完成自测后，这里会显示回忆率和复习时间。'}
    </p>
  }
  const recall = learning.recall === null ? null : Math.round(learning.recall * 100)

  return <section className="space-y-3 rounded-xl bg-muted/60 p-3 text-xs leading-5 sm:p-4" aria-label="记忆概况">
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <LearningBadge learning={learning} />
      <span className="text-muted-foreground">{riskLabel(learning)}{learning.due && ' · 已到复习时间'}</span>
    </div>
    <dl className="grid grid-cols-2 gap-3 tabular-nums">
      <div>
        <dt className="text-muted-foreground">长期稳定性</dt>
        <dd className="section-title"><Stability days={learning.stabilityDays} /></dd>
      </div>
      <div>
        <dt className="text-muted-foreground">当前回忆率</dt>
        <dd className="section-title flex flex-wrap items-center gap-2">
          {recall === null ? '暂无估计' : <>
            <span>约 {recall}%</span>
            <span aria-hidden className="h-1.5 min-w-9 max-w-24 flex-1 overflow-hidden rounded-full bg-foreground/10">
              <span className="block h-full rounded-full bg-primary" style={{ width: recall + '%' }} />
            </span>
          </>}
        </dd>
      </div>
    </dl>
    <dl className="grid gap-x-4 gap-y-1 border-t pt-2 sm:grid-cols-2">
      <div><dt className="mr-2 inline text-muted-foreground">上次复习</dt><dd className="inline">{date(learning.lastReviewAt)}</dd></div>
      <div><dt className="mr-2 inline text-muted-foreground">下次复习</dt><dd className="inline">{date(learning.dueAt)}</dd></div>
      <div><dt className="mr-2 inline text-muted-foreground">最近自评</dt><dd className="inline">{learning.lastRating ? ['忘了', '费力想起', '记得', '很熟'][learning.lastRating - 1] : '—'}</dd></div>
      <div><dt className="mr-2 inline text-muted-foreground">有效评分</dt><dd className="inline">{learning.reviewCount} 次，其中忘了 {learning.forgottenCount} 次</dd></div>
    </dl>
    <p className="text-muted-foreground">
      稳定性估计记忆能维持多久，回忆率还取决于上次复习时间。{learning.limitedEvidence && '跨日回忆依据不足，目前仅作初步估计。'}
    </p>
  </section>
}
