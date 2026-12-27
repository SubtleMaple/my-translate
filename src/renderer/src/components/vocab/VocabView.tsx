import { useEffect, useLayoutEffect, useRef } from 'react'
import { BookOpen, Play, SearchX } from 'lucide-react'
import { LEARNING_LABELS } from '@shared/learning'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useReviewStore } from '@/stores/reviewStore'
import { useVocabStore } from '@/stores/vocabStore'
import { ReviewView } from './ReviewView'
import { VocabEntryDialog } from './VocabEntryDialog'
import { VocabExportDialog } from './VocabExportDialog'
import { VocabGroups } from './VocabGroups'
import { VocabList } from './VocabList'
import { VocabToolbar } from './VocabToolbar'
import { VocabWordCloud } from './VocabWordCloud'

export function VocabView() {
  // Unmount every word, tooltip and dialog before showing a recall prompt.
  const reviewing = useReviewStore(s => s.visible)
  return reviewing ? <ReviewView /> : <Collection />
}

function Collection() {
  const entries = useVocabStore(s => s.entries)
  const loading = useVocabStore(s => s.loading)
  const error = useVocabStore(s => s.error)
  const search = useVocabStore(s => s.search)
  const filter = useVocabStore(s => s.learningFilter)
  const sortBy = useVocabStore(s => s.sortBy)
  const view = useVocabStore(s => s.viewMode)
  const scroll = useRef<HTMLDivElement>(null)
  const filtered = !!search || filter !== 'all'

  useEffect(() => {
    const { load, refresh } = useVocabStore.getState()
    void load()
    const onFocus = () => void refresh(true)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  useLayoutEffect(() => {
    const container = scroll.current!
    return () => useVocabStore.getState().suspend(container.scrollTop)
  }, [])

  useLayoutEffect(() => {
    const container = scroll.current!
    const target = useVocabStore.getState().scrollOffset
    container.scrollTop = target
    if (target <= container.scrollTop + 1) return
    // Cloud geometry or a long, asynchronously expanded entry may not exist
    // on the first frame. Stop restoring as soon as the reader interacts.
    const observer = new ResizeObserver(() => {
      container.scrollTop = target
      if (container.scrollTop + 1 >= target) stop()
    })
    observer.observe(container.firstElementChild!)
    const events = ['wheel', 'pointerdown', 'keydown']
    function stop() {
      observer.disconnect()
      for (const event of events) container.removeEventListener(event, stop)
    }
    for (const event of events) container.addEventListener(event, stop, { passive: true })
    return stop
  }, [view, search, filter, sortBy])

  function review() {
    useVocabStore.setState({ expandedId: null, selectedId: null })
    useReviewStore.getState().open(useVocabStore.getState().searchInput.trim())
  }

  // Reserve space for the sticky toolbar. Native scroll anchoring would add
  // the height of a reloaded detail panel to the offset restored above.
  return <div ref={scroll} className="relative h-full overflow-y-auto scroll-pt-24 [overflow-anchor:none] min-[900px]:scroll-pt-14">
    <div className="page-shell max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 sm:flex sm:items-baseline sm:gap-3">
          <h1 className="page-title">生词本</h1>
          <p role="status" className="caption tabular-nums">{loading ? '正在更新…' :
            (filtered ? '匹配 ' : '') + entries.length + ' 个词条'}</p>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <VocabExportDialog />
          <Button size="sm" onClick={review}><Play />开始自测</Button>
        </div>
      </header>

      <VocabToolbar />
      {error && <div role="alert" className="flex items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive">
        <span className="min-w-0 flex-1">{error}</span>
        <Button size="sm" variant="outline" onClick={() => void useVocabStore.getState().refresh()}>重试</Button>
      </div>}

      {entries.length ? (
        <div aria-busy={loading} key={JSON.stringify([view, search, filter, sortBy])}>
          {view === 'list' && <VocabList entries={entries} />}
          {view === 'groups' && <VocabGroups entries={entries} />}
          {view === 'cloud' && <VocabWordCloud entries={entries} />}
        </div>
      ) : loading ? (
        <div className="space-y-2" aria-hidden>{[1, 2, 3].map(n => <Skeleton key={n} className="h-20 rounded-xl" />)}</div>
      ) : !error && (
        <section className="sheet flex min-h-40 flex-col items-center justify-center gap-2 p-5 text-center sm:min-h-60">
          {filtered ? <SearchX className="size-7 text-muted-foreground" /> : <BookOpen className="size-7 text-primary" />}
          <h2 className="section-title">{filtered ? '没有找到匹配的词条' : '生词本还是空的'}</h2>
          {filtered ? <>
            <p className="caption max-w-full [overflow-wrap:anywhere]">
              {[search && '「' + search + '」', filter !== 'all' && LEARNING_LABELS[filter]].filter(Boolean).join(' · ')}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {search && <Button size="sm" variant="outline" onClick={() => useVocabStore.getState().setSearchInput('')}>清空搜索</Button>}
              {filter !== 'all' && <Button size="sm" variant="outline" onClick={() => void useVocabStore.getState().setLearningFilter('all')}>显示全部状态</Button>}
            </div>
          </> : <p className="caption max-w-xs">在翻译页摘录单词或短语，也可以在查词后收藏。词义、例句和学习记录都会保存在这里。</p>}
        </section>
      )}
      <VocabEntryDialog />
    </div>
  </div>
}
