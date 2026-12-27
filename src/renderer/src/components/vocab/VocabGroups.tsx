import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { LEARNING_LABELS, learningStageOrder } from '@shared/learning'
import type { LearningStage, VocabViewItem } from '@shared/types'
import { useVocabStore } from '@/stores/vocabStore'
import { VocabTagList } from './VocabTagList'

const STAGE_HINT: Record<LearningStage, string> = {
  fragile: '最近忘记或正在重学',
  learning: '还在学习或缺少跨日自测记录',
  developing: '跨日回忆成功，稳定性不足 30 天',
  stable: '跨日回忆成功，稳定性至少 30 天',
  unseen: '还没有可用的自测记录'
}

function Group({ stage, items, total }: { stage: LearningStage; items: VocabViewItem[]; total: number }) {
  const [open, setOpen] = useState(true)
  const due = items.reduce((sum, entry) => sum + Number(entry.learning.due), 0)
  return <details className="sheet group" data-learning-stage={stage} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-3 hover:bg-accent/40 sm:p-4">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted-foreground">
          <span className="learning-ink section-title flex items-center gap-2">
            <span className="size-2 rounded-full bg-current" aria-hidden />{LEARNING_LABELS[stage]}
          </span>
          <span>{items.length} 个词</span>
          {due > 0 && <span className="text-destructive">{due} 个到期</span>}
        </span>
        <span className="caption mt-1 block">{STAGE_HINT[stage]}</span>
      </span>
      <span className="block w-1/6 min-w-10 rounded-full bg-muted min-[440px]:w-1/5" aria-hidden>
        <span className="learning-ink block h-1.5 rounded-full bg-current" style={{ width: items.length / total * 100 + '%' }} />
      </span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
    </summary>
    {open && <div className="border-t p-3 sm:p-4"><VocabTagList source="group" entries={items} /></div>}
  </details>
}

export function VocabGroups({ entries }: { entries: VocabViewItem[] }) {
  const sortBy = useVocabStore(s => s.sortBy)
  const groups = useMemo(() => {
    const byStage = new Map<LearningStage, VocabViewItem[]>()
    for (const entry of entries) {
      const stage = entry.learning.stage
      const list = byStage.get(stage) ?? []
      list.push(entry)
      byStage.set(stage, list)
    }
    return byStage
  }, [entries])

  return <section className="space-y-3" aria-label="熟悉度分组视图">
    {learningStageOrder(sortBy).map(stage => {
      const group = groups.get(stage)
      return group && <Group key={stage} stage={stage} items={group} total={entries.length} />
    })}
    <p className="caption">分组参考长期熟悉度，组内沿用当前排序。横条表示该组占当前结果的比例。</p>
  </section>
}
