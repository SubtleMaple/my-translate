import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, BookmarkPlus, BookOpen, Check, CircleAlert, Loader2, Pause, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import type { WordLookup } from '@shared/types'
import { DictionaryText } from '@/components/DictionaryText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/message'
import { useLookupStore } from '@/stores/lookupStore'
import { useRecommendationStore } from '@/stores/recommendationStore'
import { useUiStore } from '@/stores/uiStore'
import { RecommendationPanel } from './RecommendationPanel'

function SaveWord({ word }: { word: string }) {
  const [saved, setSaved] = useState(false)
  const saving = useLookupStore(state => state.saving)
  const save = useLookupStore(state => state.save)
  useEffect(() => {
    let sequence = 0
    async function refresh() {
      const ticket = ++sequence
      try {
        const exists = await window.api.hasVocabWord(word)
        if (ticket === sequence) setSaved(exists)
      } catch {
        // A later save is still safe. The service deduplicates by headword.
      }
    }
    void refresh()
    const off = window.api.onVocabChanged(refresh)
    return () => { sequence++; off() }
  }, [word])

  async function add() {
    try {
      if (await save()) {
        setSaved(true)
        toast.success('已加入生词本')
      }
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
  return <Button variant={saved ? 'secondary' : 'default'} disabled={saving || saved} onClick={() => void add()}>
    {saving ? <Loader2 className="animate-spin" /> : saved ? <Check /> : <BookmarkPlus />}
    {saved ? '已收录' : '加入生词本'}
  </Button>
}

function LookupResult({ entry }: { entry: WordLookup }) {
  // The generated template also contains the three fields shown in the header.
  // Preserve any differently structured detail in full.
  const usage = entry.detail.indexOf('\n### 详细用法\n')
  const detail = entry.detail.startsWith('### 基本信息\n') && usage > 0 ? entry.detail.slice(usage + 1) : entry.detail
  return <article className="sheet p-4 [overflow-wrap:anywhere] sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="word-headword text-[32px] leading-tight text-primary sm:text-4xl" lang="en">{entry.word}</h2>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {entry.phonetic}
          {entry.pos && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">{entry.pos}</span>}
        </p>
      </div>
      <SaveWord word={entry.word} />
    </div>
    <p className="mt-4 text-lg font-medium leading-relaxed">{entry.brief}</p>
    <div className="mt-3 border-b pb-4 text-[13px] leading-6 text-muted-foreground">
      {entry.original !== entry.word && <span className="mr-2 font-medium text-primary">{entry.original} → {entry.word}</span>}
      {entry.explanation}
    </div>
    <DictionaryText text={detail} />
    <p className="caption mt-5 border-t pt-3">释义与例句由模型生成</p>
  </article>
}

function CorpusShortcut({ browsing }: { browsing: boolean }) {
  const progress = useRecommendationStore(s => s.page?.corpusProgress)
  const reviewing = useRecommendationStore(s => s.reviewing)
  const importing = useRecommendationStore(s => s.importing)
  const pause = useRecommendationStore(s => s.pauseReview)
  const count = progress && (progress.done + ' / ' + progress.total)
  if (!browsing) {
    if (!progress || !reviewing) return null
    return <Button variant="ghost" size="sm" className="gap-1 px-1.5 text-primary" aria-label="暂停精筛"
      onClick={() => void pause()}><Pause />精筛 {count}</Button>
  }
  return <Button variant="ghost" size="sm" className="px-2 text-primary" aria-label="前往阅读语料"
    onClick={() => {
      const section = document.getElementById('reading-corpus')
      section?.focus({ preventScroll: true })
      section?.scrollIntoView({ block: 'start' })
    }}>
    {reviewing || importing ? <Loader2 className="animate-spin" /> : <BookOpen />}
    {importing ? '正在导入' : progress ? (reviewing ? '精筛 ' : '精筛已暂停 ') + count : '阅读语料'}
  </Button>
}

export function LookupView() {
  const { input, result, requestId, error, setInput, search, cancel } = useLookupStore()
  const field = useRef<HTMLInputElement>(null)
  const mobile = window.api.platform === 'android'
  const searching = Boolean(requestId)
  const browsing = !result && !searching && !error

  useEffect(() => {
    if (mobile) return
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.metaKey ||
        document.querySelector('[role="dialog"]')) return
      if (event.ctrlKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        field.current?.select()
      } else if (event.key === 'Escape' && !event.repeat && !event.ctrlKey &&
        (!browsing || document.activeElement === field.current)) {
        event.preventDefault()
        if (searching) cancel()
        else {
          setInput('')
          field.current?.focus()
        }
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [mobile, browsing, searching, cancel, setInput])

  useEffect(() => {
    if (!browsing) field.current?.closest('main')?.scrollTo({ top: 0 })
  }, [browsing])

  function clear(focus: boolean) {
    setInput('')
    if (focus) field.current?.focus()
  }

  function submit() {
    if (mobile) field.current?.blur()
    void search()
  }

  return <div className="page-shell max-w-4xl">
    <div className="flex items-center justify-between gap-2">
      <h1 className="page-title mr-auto">查词</h1>
      <CorpusShortcut browsing={browsing} />
      {!browsing && <Button variant="ghost" size="sm" className="px-2 text-primary" onClick={() => clear(false)}>
        <ArrowLeft />返回推荐
      </Button>}
    </div>
    <form role="search" className="sheet flex items-center gap-1 p-1.5 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10"
      onSubmit={event => { event.preventDefault(); submit() }}>
      <Search className="ml-2 size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
      <Input ref={field} aria-label="查询英文单词" placeholder="输入英文单词" value={input} maxLength={160}
        onChange={e => setInput(e.target.value)} enterKeyHint="search" autoComplete="off" autoCorrect="off"
        autoCapitalize="none" spellCheck={false} lang="en"
        autoFocus={!mobile && browsing}
        className="h-10 min-w-0 flex-1 border-0 px-1 text-base shadow-none focus-visible:ring-0 md:text-base" />
      {input && !searching && <Button type="button" size="icon" variant="ghost" aria-label="清空查询"
        className="shrink-0 text-muted-foreground" onClick={() => clear(true)}><X /></Button>}
      {!input && !mobile && <kbd className="mr-2 hidden rounded border bg-muted px-1.5 py-1 text-[11px] text-muted-foreground sm:block">Ctrl K</kbd>}
      {searching
        ? <Button type="button" variant="secondary" onClick={cancel}><X />取消</Button>
        : <Button type="submit" disabled={!input.trim()}>查询</Button>}
    </form>

    {searching && <div role="status" className="flex items-center gap-2 px-1 py-3 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin text-primary" />正在查询释义和用法…
    </div>}
    {error && <div role="alert" className="sheet space-y-3 p-4 text-sm">
      <p className="flex items-start gap-2 text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={submit}>重试</Button>
        <Button size="sm" variant="ghost" onClick={() => useUiStore.getState().setView('settings')}>模型设置</Button>
      </div>
    </div>}
    {result && <LookupResult key={result.id} entry={result} />}
    {browsing && <RecommendationPanel />}
  </div>
}
