import { memo, useLayoutEffect, useRef } from 'react'
import { ChevronDown, Loader2, NotebookPen } from 'lucide-react'
import type { VocabViewItem } from '@shared/types'
import { LEARNING_LABELS, riskLabel } from '@shared/learning'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useVocabStore } from '@/stores/vocabStore'
import { LearningBadge } from './LearningInfo'
import { VocabEntryPanel } from './VocabEntryPanel'

export const VocabCard = memo(function VocabCard({ entry }: { entry: VocabViewItem }) {
  const expanded = useVocabStore(s => s.expandedId === entry.id)
  const toggle = useVocabStore(s => s.toggleExpand)
  const { learning, status } = entry
  const stage = learning.unavailable ? '学习记录暂不可用' : LEARNING_LABELS[learning.stage]
  const detailId = 'vocab-detail-' + entry.id
  const toggleRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (expanded && toggleRef.current === document.activeElement) {
      toggleRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [expanded])

  return <>
    <button
      type="button" data-word-toggle ref={toggleRef}
      className={cn(
        'block w-full rounded-xl px-3.5 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-inset sm:px-5 sm:py-4',
        expanded && 'bg-primary/5 hover:bg-primary/5'
      )}
      aria-expanded={expanded} aria-controls={detailId}
      aria-label={entry.word + '，' + stage + (expanded ? '，收起详情' : '，展开详情')}
      aria-describedby={'vocab-summary-' + entry.id + (expanded ? '' : ' vocab-brief-' + entry.id)}
      onClick={() => toggle(entry.id)}
    >
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 [overflow-wrap:anywhere]">
          <span lang="en" className={cn('word-headword text-xl font-semibold leading-6 sm:text-[22px]', !expanded && 'line-clamp-2')}>{entry.word}</span>
          {!expanded && entry.phonetic && <span className="caption line-clamp-1">{entry.phonetic}</span>}
        </span>
        <LearningBadge learning={learning} />
        <ChevronDown aria-hidden className={cn('mt-1 size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
      </span>
      {!expanded && (status === 'pending' ? (
        <span id={'vocab-brief-' + entry.id} className="caption mt-1 flex items-center gap-2"><Loader2 className="size-3.5 animate-spin" />正在生成详情</span>
      ) : (
        <span id={'vocab-brief-' + entry.id} className="mt-1 line-clamp-2 text-sm leading-6 [overflow-wrap:anywhere]">
          {entry.pos && <span className="mr-2 italic text-muted-foreground">{entry.pos}</span>}
          {entry.brief || (status === 'ready' ? '暂无简释' : '')}
          {status === 'failed' && <span className="text-destructive">详情待重试</span>}
        </span>
      ))}
      <span id={'vocab-summary-' + entry.id} className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
        <span>摘录 {entry.count} 次</span>
        {learning.hasReview && !learning.unavailable && <>
          <span>自测 {learning.reviewCount} 次{learning.limitedEvidence && ' · 初步'}</span>
          <span>{riskLabel(learning)}</span>
        </>}
        {learning.due && <span className="font-medium text-destructive">已到期</span>}
        {entry.hasNote && <NotebookPen aria-label="已写备注" className="size-3.5" />}
        <span className="ml-auto">{formatRelativeTime(entry.createdAt)}</span>
      </span>
    </button>
    {expanded && (
      <div id={detailId} className="min-w-0 space-y-3 px-3.5 pb-4 pt-3 [overflow-wrap:anywhere] sm:px-5">
        <VocabEntryPanel id={entry.id} learning={learning} />
      </div>
    )}
  </>
})
