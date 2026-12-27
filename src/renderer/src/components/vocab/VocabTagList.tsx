import { useState } from 'react'
import { learningTooltip } from '@shared/learning'
import type { VocabViewItem } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useVocabStore } from '@/stores/vocabStore'

const BATCH = 60

/** Shared, accessible alternative to the graphic. Whole phrases stay together. */
export function VocabTagList({ entries, source }: { entries: VocabViewItem[]; source: 'group' | 'cloud' }) {
  const [limit, setLimit] = useState(BATCH)
  const select = useVocabStore(s => s.selectEntry)
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {entries.slice(0, limit).map(entry => (
        <button key={entry.id} type="button"
          data-group-word={source === 'group' ? entry.id : undefined}
          data-cloud-fallback={source === 'cloud' ? entry.id : undefined}
          data-learning-stage={entry.learning.stage}
          className="learning-tag inline-flex min-h-9 min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-sm hover:bg-accent [@media(pointer:coarse)]:min-h-11"
          aria-label={'查看 ' + entry.word + (entry.learning.due ? '，已到期' : '')}
          aria-haspopup="dialog" title={learningTooltip(entry)} onClick={() => select(entry.id)}>
          <span lang="en" className="min-w-0 break-words [overflow-wrap:anywhere]">{entry.word}</span>
          {entry.learning.due && <span className="shrink-0 text-[11px] text-destructive">到期</span>}
        </button>
      ))}
    </div>
    {entries.length > limit && (
      <Button size="sm" variant="ghost" className="w-full text-xs" onClick={() => setLimit(limit + BATCH)}>
        继续显示其余词条（还有 {entries.length - limit} 个）
      </Button>
    )}
  </div>
}
