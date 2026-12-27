import { useEffect } from 'react'
import { ArrowUpRight, Check, Loader2, RefreshCw, Undo2, X } from 'lucide-react'
import { CEFR_LEVELS, TOPIC_LABELS, type RecommendationPage, type WordRecommendation } from '@shared/types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useLookupStore } from '@/stores/lookupStore'
import { useRecommendationStore } from '@/stores/recommendationStore'
import { useUiStore } from '@/stores/uiStore'
import { CorpusTools } from './CorpusTools'

function Candidate({ item, locked }: { item: WordRecommendation; locked: boolean }) {
  function lookUp() {
    useRecommendationStore.getState().cancel()
    const lookup = useLookupStore.getState()
    lookup.setInput(item.word)
    void lookup.search(item.id)
  }
  const feedback = useRecommendationStore(s => s.feedback)

  return <article data-recommendation-word={item.word} className="sheet flex flex-col">
    <button className="group flex min-w-0 flex-1 flex-col gap-1.5 rounded-xl p-3 text-left hover:bg-primary/5 sm:gap-2 sm:p-4"
      aria-label={'查询推荐词 ' + item.word} onClick={lookUp}>
      <span className="flex w-full min-w-0 items-center gap-2">
        <span lang="en" className="word-headword min-w-0 flex-1 text-[23px] leading-tight [overflow-wrap:anywhere] group-hover:text-primary">
          {item.word}
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-primary" />
      </span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary" title="估计难度">{item.level}</span>
        <span>{item.source === 'corpus' ? '阅读语料' : TOPIC_LABELS[item.topic]}</span>
      </span>
      <span className="caption [overflow-wrap:anywhere]">{item.reason}</span>
    </button>
    <div className="mx-2 flex flex-wrap items-center border-t py-0.5 text-muted-foreground">
      <Button size="sm" variant="ghost" className="h-10 flex-1 gap-1 px-1.5 text-xs" disabled={locked}
        aria-label={'已认识 ' + item.word} onClick={() => void feedback(item.id, 'known')}>
        <Check />已认识
      </Button>
      <Button size="sm" variant="ghost" className="h-10 flex-1 gap-1 px-1.5 text-xs" disabled={locked}
        aria-label={'不感兴趣 ' + item.word} onClick={() => void feedback(item.id, 'skip')}>
        <X />不感兴趣
      </Button>
    </div>
  </article>
}

function StartingLevel({ locked, configured }: { locked: boolean; configured: boolean }) {
  const preference = useRecommendationStore(s => s.preference)
  return <div className="sheet p-3 sm:p-4">
    <h3 className="text-sm font-medium">选择起始难度</h3>
    <p className="caption mt-1">{configured ? '选择后，模型会生成首批推荐词。' : '设置模型后，会按这个难度推荐。'}</p>
    <div className="mt-3 grid grid-cols-3 gap-2">
      {['基础', '进阶', '高阶'].map((group, index) => <div key={group} className="min-w-0 text-center">
        <div className="grid grid-cols-2 gap-1">
          {CEFR_LEVELS.slice(index * 2, index * 2 + 2).map(level => <Button
            key={level} variant="outline" className="px-0 text-primary" disabled={locked}
            onClick={() => void preference({ coldLevel: level })}>{level}</Button>)}
        </div>
        <p className="caption mt-1.5">{group}</p>
      </div>)}
    </div>
  </div>
}

function BatchProgress({ page }: { page: RecommendationPage }) {
  if (!page.batchSize) return null
  return <div aria-label="本批候选进度" className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p className="caption tabular-nums" role="status">
      本批剩余 <strong className="font-medium text-foreground">{page.remainingCount} / {page.batchSize}</strong> 个
      {page.items.length > 0 && ' · 当前显示 ' + page.items.length + ' 个'}
    </p>
    <div className="flex min-w-20 flex-1 gap-1" aria-hidden="true">
      {Array.from({ length: page.batchSize }, (_, index) => <span key={index}
        className={cn('h-1.5 flex-1 rounded-full bg-border', index < page.remainingCount && 'bg-primary/35',
          index < page.items.length && 'bg-primary')} />)}
    </div>
  </div>
}

function Preferences({ page, locked }: { page: RecommendationPage; locked: boolean }) {
  const preference = useRecommendationStore(s => s.preference)
  const undo = useRecommendationStore(s => s.undo)
  return <>
    {!page.needsLevel && page.items.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="caption">这批词的难度</span>
      <div className="flex gap-1.5">
        {([['easy', '偏简单'], ['right', '合适'], ['hard', '偏难']] as const).map(([key, label]) =>
          <Button key={key} size="sm" variant="outline" className="h-10 px-2.5 text-xs" disabled={locked}
            onClick={() => void preference({ difficulty: key })}>{label}</Button>)}
      </div>
    </div>}
    {!!page.feedback.length && <details className="text-xs">
      <summary className="cursor-pointer py-2 text-muted-foreground">已标记 {page.feedback.length} 个词 · 可撤销</summary>
      <div className="sheet mt-1 max-h-48 divide-y overflow-y-auto px-3">
        {page.feedback.map(item => <div key={item.word} className="flex items-center justify-between gap-2 py-1">
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.word}
            <span className="text-muted-foreground"> · {item.kind === 'known' ? '已认识' : '不感兴趣'}</span>
          </span>
          <Button variant="ghost" size="sm" className="shrink-0 text-xs" disabled={locked}
            aria-label={'撤销 ' + item.word} onClick={() => void undo(item.word)}><Undo2 />撤销</Button>
        </div>)}
      </div>
    </details>}
  </>
}

export function RecommendationPanel() {
  const { page, busy, generating, importing, error, load, cancel } = useRecommendationStore()
  useEffect(() => {
    void load()
    const off = window.api.onVocabChanged(() => void load({ allowGenerate: false }))
    return () => { off(); cancel() }
  }, [load, cancel])

  const locked = busy || importing
  const cold = page?.needsLevel && !page.items.length && !page.corpusCount
  const canRefresh = page && (page.corpusCount > 0 || (page.canGenerate && !page.needsLevel))
  const guidance = page && !cold && page.message !== page.corpusNotice ? page.message : ''

  return <>
    <section aria-label="为你推荐" aria-busy={locked} className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="section-title flex flex-wrap items-center gap-2">
            <span>为你推荐</span>
            {page && !page.needsLevel && <span className="text-xs font-medium text-primary">目标 {page.targetLevel}</span>}
          </h2>
          {page && !cold && <p className="caption">
            {page.estimatedLevel ? '词库估计 ' + page.estimatedLevel + ' · 参考 ' + page.sampleSize + ' 词' :
              page.coldLevel ? '起始难度 ' + page.coldLevel : ''}
            {page.topics.length > 0 && ' · ' + page.topics.map(t => TOPIC_LABELS[t]).join('、')}
          </p>}
        </div>
        {generating ? <Button size="sm" variant="ghost" onClick={cancel}><Loader2 className="animate-spin" />取消推荐</Button> :
          !cold && <Button variant="outline" size="sm" aria-label="更新推荐" disabled={locked || (!canRefresh && Boolean(page))}
            title={page?.corpusCount ? '优先从语料池更新' : '请求模型生成新的一批'}
            onClick={() => void load({ action: 'refresh' })}><RefreshCw />刷新</Button>}
      </div>

      {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
      {page && <>
        {cold && <StartingLevel locked={locked} configured={page.canGenerate} />}
        <BatchProgress page={page} />
        {page.items.length > 0 && <div className="grid min-w-0 gap-2.5 sm:grid-cols-3">
          {page.items.map(item => <Candidate key={item.id} item={item} locked={locked} />)}
        </div>}
        {guidance && !error && !generating && <p role="status" className="caption break-words">{guidance}</p>}
        {!page.canGenerate && <Button size="sm" variant="outline"
          onClick={() => useUiStore.getState().setView('settings')}>配置推荐模型</Button>}
        <Preferences page={page} locked={locked} />
      </>}
    </section>
    <CorpusTools />
  </>
}
