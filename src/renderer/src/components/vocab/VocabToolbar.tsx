import { useEffect, useRef } from 'react'
import { Cloud, Layers, List, RefreshCw, Search, X } from 'lucide-react'
import { CLOUD_METRICS, LEARNING_LABELS, VOCAB_SORTS } from '@shared/learning'
import { LEARNING_STAGES, type CloudMetric, type LearningFilter, type VocabSortBy } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useVocabStore } from '@/stores/vocabStore'

const MODES = [
  { mode: 'list', label: '列表', icon: List },
  { mode: 'cloud', label: '词云', icon: Cloud },
  { mode: 'groups', label: '分组', icon: Layers }
] as const

function WordSearch() {
  const input = useRef<HTMLInputElement>(null)
  const value = useVocabStore(s => s.searchInput)
  const search = useVocabStore(s => s.setSearchInput)

  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f' ||
          event.isComposing || document.querySelector('[role="dialog"],[role="listbox"]')) return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener('keydown', focus)
    return () => window.removeEventListener('keydown', focus)
  }, [])

  function clear() {
    search('')
    input.current?.focus()
  }

  return <div className="relative min-w-0 flex-1">
    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    <Input ref={input} value={value} onChange={event => search(event.target.value)} maxLength={10_000}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' && value) clear()
        if (event.key === 'Enter') void useVocabStore.getState().refresh()
      }}
      placeholder="搜索生词" aria-label="搜索生词" aria-keyshortcuts="Control+F"
      title="搜索词头、摘录原词、释义或备注"
      className="h-10 rounded-xl bg-card px-9 text-sm shadow-none placeholder:text-[13px]" />
    {value && <button type="button" aria-label="清空搜索" className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
      onClick={clear}><X className="size-4" /></button>}
  </div>
}

export function VocabToolbar() {
  const mode = useVocabStore(s => s.viewMode)
  const filter = useVocabStore(s => s.learningFilter)
  const counts = useVocabStore(s => s.stageCounts)
  const matched = useVocabStore(s => s.matchedCount)
  const evaluatedAt = useVocabStore(s => s.evaluatedAt)
  const loading = useVocabStore(s => s.loading)
  const sortBy = useVocabStore(s => s.sortBy)
  const metric = useVocabStore(s => s.cloudMetric)
  const { setSortBy, setCloudMetric, setLearningFilter, setViewMode, refresh } = useVocabStore.getState()
  const cloud = mode === 'cloud'
  const selector = 'h-10 rounded-xl bg-card px-2 text-xs shadow-none min-[400px]:text-[13px]'

  return <div className="sticky top-0 z-10 -my-1 flex flex-col gap-2 bg-background py-1 min-[900px]:flex-row">
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <WordSearch />
      <Select value={cloud ? metric : sortBy} onValueChange={value =>
        void (cloud ? setCloudMetric(value as CloudMetric) : setSortBy(value as VocabSortBy))}>
        <SelectTrigger aria-label={cloud ? '词云字号指标' : '生词排序'}
          className={cn(selector, 'w-[126px] shrink-0 min-[400px]:w-36')}><SelectValue /></SelectTrigger>
        <SelectContent>{(cloud ? CLOUD_METRICS : VOCAB_SORTS).map(item =>
          <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
        )}</SelectContent>
      </Select>
    </div>
    <div className="flex items-center gap-1.5 min-[400px]:gap-2">
      <div className="segment flex-1 min-[900px]:w-[216px]" role="group" aria-label="词库展示方式">
        {MODES.map(({ mode: value, label, icon: Icon }) =>
          <button key={value} type="button" aria-pressed={mode === value} aria-label={label + '视图'}
            onClick={() => void setViewMode(value)}>
            <Icon aria-hidden className="hidden size-3.5 min-[400px]:block" />{label}
          </button>
        )}
      </div>
      <Select value={filter} onValueChange={value => void setLearningFilter(value as LearningFilter)}>
        <SelectTrigger aria-label="学习状态筛选" className={cn(selector, 'w-24 min-[400px]:w-28', filter !== 'all' && 'border-primary/60 text-primary')}>
          <SelectValue>{filter === 'all' ? '全部状态' : LEARNING_LABELS[filter]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部状态 · {matched}</SelectItem>
          {LEARNING_STAGES.map(stage => <SelectItem key={stage} value={stage}>{LEARNING_LABELS[stage]} · {counts[stage]}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button size="icon" variant="ghost" className="shrink-0 text-muted-foreground" aria-label="刷新记忆状态"
        disabled={loading} title={evaluatedAt ? '刷新记忆状态 · 上次更新 ' + new Date(evaluatedAt).toLocaleTimeString() : '刷新记忆状态'}
        onClick={() => void refresh()}><RefreshCw className={cn(loading && 'animate-spin')} /></Button>
    </div>
  </div>
}
