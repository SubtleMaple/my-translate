import { useState } from 'react'
import { ChevronDown, Eye, RotateCcw, SkipForward } from 'lucide-react'
import type { ReviewAnswer, ReviewRating, ReviewSessionView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useReviewStore } from '@/stores/reviewStore'
import { cn } from '@/lib/utils'
import { VocabDefinition } from './VocabDefinition'

export const RATINGS = [
  { value: 1, label: '忘了', hint: '没想起或想错了', color: 'text-destructive' },
  { value: 2, label: '费力想起', hint: '揭晓前想起，但吃力', color: 'text-[hsl(var(--learning-warm))]' },
  { value: 3, label: '记得', hint: '正常独立回忆', color: 'text-primary' },
  { value: 4, label: '很熟', hint: '立即想起且确定', color: 'text-foreground' }
] as const

function interval(due: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((due - now) / 60_000))
  if (minutes < 60) return '约 ' + minutes + ' 分钟后'
  if (minutes < 1440) return '约 ' + Math.round(minutes / 60) + ' 小时后'
  return '约 ' + Math.round(minutes / 1440) + ' 天后'
}

function Answer({ answer }: { answer: ReviewAnswer }) {
  const [expanded, setExpanded] = useState(false)
  return <div aria-label="自测答案" className="mt-2 space-y-3">
    <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-base font-medium leading-7 sm:text-lg">{answer.brief}</p>
    {(answer.contextSentence || answer.note || answer.detail) && (
      <details className="group rounded-xl bg-muted/50 px-3" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-[13px] font-medium">
          原句与完整用法<ChevronDown className="size-4 transition-transform group-open:rotate-180" />
        </summary>
        {expanded && <div className="space-y-3 pb-3 pt-1 text-sm leading-6">
          {answer.contextSentence && <p className="max-h-48 overflow-y-auto whitespace-pre-wrap italic text-muted-foreground">{answer.contextSentence}</p>}
          {answer.note && <p className="max-h-48 overflow-y-auto whitespace-pre-wrap">我的备注 · {answer.note}</p>}
          {answer.detail && <VocabDefinition text={answer.detail} />}
        </div>}
      </details>
    )}
  </div>
}

export function ReviewQuestion({ session }: { session: ReviewSessionView }) {
  const { question, answer } = session
  if (!question) return null
  return <section data-review-question={question.id} aria-labelledby="review-word"
    className={cn('sheet min-h-full p-3.5 [overflow-wrap:anywhere] sm:p-6',
      !answer && 'flex flex-col items-center justify-center text-center')}>
    {question.repeat > 0 && <p className="mb-2 text-xs font-medium text-primary">第 {question.repeat} 次加练</p>}
    <div className={answer ? 'flex flex-wrap items-baseline gap-x-3 gap-y-1' : 'w-full'}>
      <h2 id="review-word" lang="en" className={cn('word-headword min-w-0 font-semibold',
        answer ? 'text-2xl sm:text-3xl' : 'text-3xl min-[400px]:text-4xl sm:text-5xl')}>{question.word}</h2>
      {answer && <p className="caption">{[answer.phonetic, answer.pos].filter(Boolean).join(' · ')}</p>}
    </div>
    {answer ? <Answer answer={answer} /> : <p className="mt-2 text-[13px] text-muted-foreground sm:mt-4 sm:text-sm">先回忆词义，再揭晓答案。</p>}
  </section>
}

function RatingButton({ item, session, disabled, onRate }: {
  item: typeof RATINGS[number]
  session: ReviewSessionView
  disabled: boolean
  onRate: (value: ReviewRating) => void
}) {
  const due = session.preview?.[item.value]
  return <button type="button" data-review-rating={item.value} disabled={disabled} aria-keyshortcuts={String(item.value)}
    className="sheet flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 enabled:hover:border-primary enabled:hover:bg-primary/5 disabled:opacity-60 sm:min-h-[72px]"
    title={item.value + ' · ' + item.hint} onClick={() => onRate(item.value)}>
    <span className={cn('text-[13px] font-semibold sm:text-base', item.color)}>
      <span aria-hidden className="mr-1.5 hidden text-xs font-normal sm:inline">{item.value}</span>{item.label}
    </span>
    {due !== undefined && <span className="text-[10px] leading-4 text-muted-foreground min-[400px]:text-[11px] sm:text-xs">
      {interval(due, session.serverNow)}
    </span>}
  </button>
}

export function ReviewActions({ session }: { session: ReviewSessionView }) {
  const { busy, reveal, rate, skip, undo, end } = useReviewStore()
  const desktop = window.api.platform !== 'android'
  const secondary = 'h-8 gap-1 px-1.5 text-xs text-muted-foreground min-[400px]:h-9 min-[400px]:px-3 [@media(pointer:coarse)]:h-11'

  return <footer aria-label="自测操作" className="shrink-0 space-y-1.5">
    {session.answer ? <>
      <p className="text-center text-[11px] leading-4 text-muted-foreground sm:text-xs">
        {desktop && '1–4 评分 · '}看答案才想起请选择“忘了”
      </p>
      <div className="grid grid-cols-4 gap-1.5 min-[400px]:gap-2">
        {RATINGS.map(item => <RatingButton key={item.value} item={item} session={session} disabled={busy} onRate={rate} />)}
      </div>
    </> : <Button aria-keyshortcuts="Space" className="h-11 w-full" disabled={busy} onClick={() => void reveal()}>
      <Eye />揭晓答案{desktop && <kbd className="ml-1 rounded border border-current/30 px-1.5 py-0.5 text-[11px]">Space</kbd>}
    </Button>}
    <div className="flex items-center justify-between gap-1">
      <Button size="sm" variant="ghost" className={secondary} disabled={busy} onClick={() => void skip()}><SkipForward />跳过</Button>
      <Button size="sm" variant="ghost" className={secondary} disabled={busy || !session.canUndo} onClick={() => void undo()}><RotateCcw />撤销上一题</Button>
      <Button size="sm" variant="ghost" className={secondary} disabled={busy} title="停止本轮剩余题目，未回答的词不计分" onClick={() => void end()}>结束本轮</Button>
    </div>
  </footer>
}
