import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { LEARNING_LABELS } from '@shared/learning'
import { LEARNING_STAGES, type StudyDay, type StudySnapshot, type LearningStage } from '@shared/types'
import { useUiStore } from '@/stores/uiStore'
import { useReviewStore } from '@/stores/reviewStore'
import { useVocabStore } from '@/stores/vocabStore'
import { cn } from '@/lib/utils'
import { dateLabel, ratings, StudyRecords } from './StudyRecords'

export function Schedule({ data }: { data: StudySnapshot }) {
  const { schedule, dueNow } = data
  const max = Math.max(1, ...schedule.map(day => day.count))
  const total = schedule.reduce((count, day) => count + day.count, 0)
  return <section className="sheet p-4 sm:p-5" aria-label="未来七天到期词数">
    <div className="flex items-baseline justify-between">
      <h2 className="section-title">七天复习安排</h2>
      <span className="caption">共 {total} 词</span>
    </div>
    <ol className="mt-4 grid grid-cols-7 gap-1 text-center text-xs">
      {schedule.map(({ start, count }, i) => <li key={start} className="min-w-0">
        <StudyRecords kind="due" start={start}>
          <button disabled={!count} aria-label={dateLabel(start) + ' 到期 ' + count + ' 词'}
            className="flex w-full flex-col items-center rounded-lg py-1 enabled:hover:bg-primary/10">
            <span className={cn('font-medium', !i && 'text-primary')}>{count}</span>
            <span className="my-2 flex h-[76px] w-4 items-end rounded-[5px] bg-muted sm:w-5">
              <span aria-hidden className={cn('w-full rounded-[5px] bg-primary', i && 'opacity-50')}
                style={{ height: count / max * 100 + '%', minHeight: count ? 2 : 0 }} />
            </span>
            <span className={i ? 'text-muted-foreground' : 'font-medium text-primary'}>{i ? dateLabel(start) : '今天'}</span>
          </button>
        </StudyRecords>
      </li>)}
    </ol>
    <p className="caption mt-3">
      {total ? '今天已到期 ' + dueNow + ' 词，稍后到期 ' + (schedule[0].count - dueNow) + ' 词。点柱子查看词表。' : '这七天暂时没有到期词。评分后会重新排期。'}
    </p>
  </section>
}

export function StageChart({ stages }: Pick<StudySnapshot, 'stages'>) {
  const total = Object.values(stages).reduce((sum, count) => sum + count, 0)
  const show = (stage: LearningStage) => {
    useReviewStore.getState().close()
    useVocabStore.getState().showStage(stage)
    useUiStore.getState().setView('vocab')
  }
  return <section className="sheet p-4 sm:p-5" aria-label="长期熟悉度分布">
    <div className="flex items-baseline justify-between">
      <h2 className="section-title">长期熟悉度</h2>
      <span className="caption">全库 {total} 词</span>
    </div>
    <div className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-md bg-muted" aria-hidden>
      {LEARNING_STAGES.map(stage => stages[stage] > 0 && <div key={stage} data-learning-stage={stage}
        style={{ flex: stages[stage], background: 'var(--learning-ink)', opacity: stage === 'unseen' ? 0.42 : 1 }} />)}
    </div>
    <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1">
      {LEARNING_STAGES.map(stage => <button key={stage} className="flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-xs enabled:hover:bg-accent disabled:text-muted-foreground"
        data-learning-stage={stage} disabled={!stages[stage]} onClick={() => show(stage)}>
        <span className={cn('learning-ink size-2 shrink-0 rounded-full bg-current', stage === 'unseen' && 'opacity-50')} />
        {LEARNING_LABELS[stage]}<span className="ml-auto">{stages[stage]}</span><ChevronRight className="size-3.5 text-muted-foreground" />
      </button>)}
    </div>
    <p className="caption mt-2">点选阶段查看对应词条。分级参考跨日回忆和记忆稳定性。</p>
  </section>
}

const sum = (day: StudyDay) => Object.values(day.ratings).reduce((n, count) => n + count, 0)

export function Activity({ days }: { days: StudyDay[] }) {
  const [week, setWeek] = useState(3)
  const [selected, setSelected] = useState(6)
  const [metric, setMetric] = useState<'reviews' | 'added'>('reviews')
  const history = days.slice(week * 7, week * 7 + 7)
  const day = history[selected]
  const totals = history.map(item => metric === 'reviews' ? sum(item) : item.added)
  const max = Math.max(1, ...totals)
  const activeDays = days.filter(item => sum(item) > 0).length
  const unit = metric === 'reviews' ? '次' : '词'
  return <section className="sheet p-4 sm:p-5 md:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="section-title">近 28 天</h2>
      <div className="segment min-w-[126px]" role="group" aria-label="统计指标">
        <button aria-pressed={metric === 'reviews'} onClick={() => setMetric('reviews')}>自评</button>
        <button aria-pressed={metric === 'added'} onClick={() => setMetric('added')}>新增词</button>
      </div>
    </div>
    <p className="caption mt-2">自测 {activeDays} 天，共 {days.reduce((n, item) => n + sum(item), 0)} 次有效评分。新增 {days.reduce((n, item) => n + item.added, 0)} 个词条。</p>
    <div className="mt-3 grid min-w-0 items-center gap-4 md:grid-cols-[1.5fr_1fr]">
      <div className="min-w-0">
        <div className="flex items-center justify-between">
          <button aria-label="前七天" className="grid size-9 place-items-center rounded-lg enabled:hover:bg-muted disabled:opacity-30" disabled={week === 0} onClick={() => setWeek(week - 1)}><ChevronLeft className="size-4" /></button>
          <p className="text-[13px] font-medium" aria-live="polite">{dateLabel(history[0].start)} – {dateLabel(history[6].start)} · {totals.reduce((a, b) => a + b)} {unit}</p>
          <button aria-label="后七天" className="grid size-9 place-items-center rounded-lg enabled:hover:bg-muted disabled:opacity-30" disabled={week === 3} onClick={() => setWeek(week + 1)}><ChevronRight className="size-4" /></button>
        </div>
        <div className="grid grid-cols-7 gap-0.5" role="group" aria-label="每日记录">
          {history.map((item, i) => <button key={item.start} onClick={() => setSelected(i)} aria-pressed={i === selected}
            aria-label={dateLabel(item.start) + ' ' + totals[i] + unit}
            className={cn('flex min-w-0 flex-col items-center gap-1.5 rounded-lg py-2 text-xs hover:bg-muted',
              i === selected && 'bg-primary/10 font-semibold text-primary')}>
            <span>{totals[i]}</span>
            <span className="flex h-[68px] w-full items-end justify-center border-b">
              <span className={cn('w-4 rounded-t-[4px] bg-primary sm:w-6', i !== selected && 'opacity-55')}
                style={{ height: totals[i] / max * 100 + '%', minHeight: totals[i] ? 2 : 0 }} />
            </span>
            <span>{item.start === days[27].start ? '今天' : dateLabel(item.start)}</span>
          </button>)}
        </div>
      </div>
      <div className="min-w-0 rounded-xl bg-muted/60 p-3.5" aria-live="polite">
        <div className="flex flex-wrap items-center gap-1 text-[13px] font-medium">
          <span className="mr-1">{dateLabel(day.start)}</span>
          <StudyRecords kind="reviews" start={day.start}>
            <button aria-label={'查看当天自评 ' + sum(day) + ' 次'} disabled={!sum(day)} className="flex min-h-9 items-center rounded-md px-1 enabled:text-primary enabled:hover:bg-primary/10">
              自评 {sum(day)} 次 {!!sum(day) && <ChevronRight className="size-3.5" />}
            </button>
          </StudyRecords>
          <StudyRecords kind="added" start={day.start}>
            <button aria-label={'查看当天新增词 ' + day.added + ' 个'} disabled={!day.added} className="flex min-h-9 items-center rounded-md px-1 enabled:text-primary enabled:hover:bg-primary/10">
              新增 {day.added} 词 {!!day.added && <ChevronRight className="size-3.5" />}
            </button>
          </StudyRecords>
        </div>
        <div className="my-3 grid grid-cols-4 gap-2 text-center text-xs text-muted-foreground md:grid-cols-2">
          {ratings.map(([key, label]) => <div key={key}><strong className="mb-1 block text-lg font-medium text-foreground">{day.ratings[key]}</strong>{label}</div>)}
        </div>
        <p className="caption">仅统计仍在词库的词条。自评含加练，跳过和撤销不计。</p>
      </div>
    </div>
  </section>
}
