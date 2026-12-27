import { Loader2, Play } from 'lucide-react'
import type { ReviewMode } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useReviewStore } from '@/stores/reviewStore'
import { useVocabStore } from '@/stores/vocabStore'

export function ReviewSetup() {
  const { overview, config, busy, configure, resume, start } = useReviewStore()
  const search = useVocabStore(s => s.searchInput.trim())
  const filtered = useVocabStore(s => s.learningFilter !== 'all')
  const tooLong = search.length > 1000
  const previous = overview?.active
  const smart = config.mode === 'smart'
  const available = overview ? smart ? overview.due + overview.fresh : overview.eligible : 0
  const count = Math.min(available, config.size)
  const disabled = busy || !!previous

  return <div className="mx-auto w-full max-w-xl space-y-3">
    {previous && (
      <section className="sheet space-y-2 border-primary/40 p-4">
        <h2 className="section-title">上次自测尚未完成</h2>
        <p className="caption">已完成 {previous.processed} / {previous.total} 个词。继续作答，或进入后结束本轮再开始新的自测。</p>
        <Button disabled={busy} onClick={() => void resume(previous.id)}><Play />继续上次自测</Button>
      </section>
    )}

    <section className="sheet space-y-4 p-4 sm:space-y-5 sm:p-6">
      <div>
        <h2 className="section-title">看英文，回忆中文释义</h2>
        {overview && <p role="status" className="caption mt-1 flex flex-wrap gap-x-3 tabular-nums">
          <span>可自测 {overview.eligible} 个</span>
          <span>到期 {overview.due} 个</span>
          <span>从未自测 {overview.fresh} 个</span>
        </p>}
        {!!overview?.unavailable && <p className="caption">{overview.unavailable} 个词条尚无可用释义，暂不出题。</p>}
      </div>

      <div className="space-y-2">
        <Label htmlFor="review-method">抽词方式</Label>
        <Select value={config.mode} disabled={disabled} onValueChange={mode => configure({ mode: mode as ReviewMode })}>
          <SelectTrigger id="review-method" className="h-10" aria-label="自测抽词方式"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="smart">智能随机 · 到期与薄弱词优先</SelectItem>
            <SelectItem value="random">全库随机 · 额外练习</SelectItem>
          </SelectContent>
        </Select>
        <p className="caption">{smart
          ? '通常抽取约八成到期词和两成未测词。优先考虑较早到期和遗忘风险较高的词。'
          : '从所选范围均匀抽取不重复的词，包括未到期词。自评会更新复习时间。'}</p>
      </div>

      <div className="grid grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] gap-3">
        <div className="space-y-2">
          <Label htmlFor="review-size">本轮词数</Label>
          <Select value={String(config.size)} disabled={disabled} onValueChange={size => configure({ size: Number(size) })}>
            <SelectTrigger id="review-size" className="h-10" aria-label="本轮词数"><SelectValue /></SelectTrigger>
            <SelectContent>{[5, 10, 20, 50].map(size =>
              <SelectItem key={size} value={String(size)}>{size} 个词</SelectItem>
            )}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="review-scope">范围</Label>
          <Select value={config.search ? 'search' : 'all'} disabled={disabled}
            onValueChange={value => configure({ search: value === 'search' ? search || config.search : undefined })}>
            <SelectTrigger id="review-scope" className="h-10" aria-label="自测范围"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部词库</SelectItem>
              <SelectItem value="search" disabled={tooLong || (!search && !config.search)}>当前搜索结果</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {tooLong && <p className="caption">搜索内容超过 1000 字，缩短后可按搜索结果自测。</p>}
      {config.search && <p className="caption [overflow-wrap:anywhere]">搜索范围「{config.search}」{filtered && '，自测不受学习状态筛选影响。'}</p>}
      {available > 0 && count < config.size && <p className="caption">当前范围有 {count} 个符合条件的词，本轮按实际数量出题。</p>}
      {!available && overview && !previous && <p className="rounded-xl bg-muted/60 p-3 text-sm leading-6">
        {overview.eligible ? '当前范围没有到期词或未测词，可以稍后回来，或选择全库随机练习。' : '先收录词条并完成释义生成，再开始自测。'}
      </p>}
      <Button className="w-full" disabled={disabled || !available} onClick={() => void start()}>
        {busy ? <Loader2 className="animate-spin" /> : <Play />}开始本轮
      </Button>
    </section>

    <p className="caption px-1">自测在本地进行。评分后，FSRS 根据回忆表现安排复习。90% 是调度目标，不代表实际记忆效果。</p>
  </div>
}
