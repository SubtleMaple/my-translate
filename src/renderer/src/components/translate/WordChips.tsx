import { memo, useMemo } from 'react'
import { BookmarkPlus, Check, ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/message'
import { selectionKey } from '@/lib/tokenize'
import { selectedEntries } from '@/lib/selection'
import { WORDS_PER_PAGE } from '@/lib/readingPages'
import { useTranslateStore } from '@/stores/translateStore'
import { useWordSelection } from './useWordSelection'
import { useReadingPosition } from './useReadingPosition'

async function saveSelections() {
  try {
    const result = await useTranslateStore.getState().addToVocab()
    if (!result) return
    const messages = []
    if (result.added.length) messages.push('新收录 ' + result.added.length + ' 条，' +
      (result.detailPaused ? '模型配置已变更，可在生词本手动生成详情' : '详情正在生成'))
    if (result.existed.length) messages.push(result.existed.length + ' 条已收录，出现次数 +1')
    const changed = result.normalized?.filter(s => s.original !== s.word).map(s => s.original + ' → ' + s.word)
    if (changed?.length) messages.push(changed.slice(0, 3).join('、') + (changed.length > 3 ? '…' : ''))
    toast.success(messages.join('，'))
  } catch (error) { toast.error('已保留选择。' + errorMessage(error)) }
}

export const WordChips = memo(function WordChips() {
  const mobile = window.api.platform === 'android'
  const { reading, selectedWords, phraseRanges, existedSelections, marks, catalogStatus, adding, addingRevision,
    revision, removeSelection, clearSelection, refreshCatalog } = useTranslateStore(useShallow(s => ({
    reading: s.reading, selectedWords: s.selectedWords, phraseRanges: s.phraseRanges, existedSelections: s.existedSelections,
    marks: s.marks, catalogStatus: s.catalogStatus, adding: s.adding, addingRevision: s.addingRevision, revision: s.revision,
    removeSelection: s.removeSelection, clearSelection: s.clearSelection, refreshCatalog: s.refreshCatalog
  })))
  const locked = revision === addingRevision
  const selection = useWordSelection(locked, revision)
  const { pages, positions, count } = reading
  const entries = useMemo(() => selectedEntries(reading, selectedWords, phraseRanges), [reading, selectedWords, phraseRanges])
  const phrases = marks.filter(mark => mark.text.includes(' '))
  const { pane, page, goTo } = useReadingPosition(reading, revision)
  const ordinal = (start: number) => (positions.get(start) ?? 0) + 1
  const warning = entries.length > 50 ? '每次最多选择 50 处，请减少选择。' :
    entries.some(entry => entry.text.length > 160) ? '单词或短语最长 160 字符，请缩短选择。' : ''
  const hint = selection.phraseMode ?
    selection.anchor === null ? '点第一个词，再点最后一个词。' : '从第 ' + (selection.anchor + 1) + ' 词起，请点最后一个词。' :
    mobile ? '轻点单词，或切换到短语模式。' : '点选单词，按住并拖动可选短语。'

  if (!count) return null
  return <section className="sheet" aria-label="摘录生词">
    <div className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center justify-between gap-1.5 rounded-t-[14px] bg-card px-3 py-2">
      <h2 className="section-title">摘录生词</h2>
      <div className="flex items-center gap-1.5">
        <button className="min-h-9 rounded-lg bg-muted px-2.5 text-[13px] font-medium text-primary hover:bg-primary/10"
          type="button" disabled={locked} aria-pressed={selection.phraseMode} onClick={selection.toggleMode}>
          {selection.phraseMode ? '切回选单词' : '选短语'}
        </button>
        {!!entries.length && <Button size="sm" className="gap-1 px-2.5" disabled={adding || !!warning} onClick={() => void saveSelections()}>
          {adding ? <Loader2 className="animate-spin" /> : <BookmarkPlus />}
          {adding ? '收录中' : '加入 ' + entries.length + ' 条'}
        </Button>}
      </div>
    </div>
    <p className="caption px-3.5" role="status">{hint}{marks.length > 0 && ' ✓ 表示该处已收录。'}</p>
    {warning && <p role="alert" className="px-3.5 text-xs text-destructive">{warning}</p>}
    {catalogStatus === 'error' && <p className="caption px-3.5" role="status">收录状态暂不可用<button className="ml-2 underline" onClick={() => void refreshCatalog()}>重试</button></p>}
    {pages.length > 1 && <div className="flex items-center justify-between gap-1 border-b px-1.5 py-1 text-xs text-muted-foreground">
      <Button size="icon" variant="ghost" className="size-9 shrink-0" aria-label="上一段" disabled={!page} onClick={() => goTo(page - 1)}><ChevronLeft /></Button>
      <select aria-label="跳至段落" className="h-9 min-w-0 rounded-lg bg-muted px-1.5 text-foreground" value={page}
        onChange={event => goTo(Number(event.target.value))}>
        {pages.map((_, index) => <option key={index} value={index}>第 {index + 1} 段</option>)}
      </select>
      <span role="status" className="text-center">{page * WORDS_PER_PAGE + 1}–{Math.min((page + 1) * WORDS_PER_PAGE, count)} 词 · 共 {count} 词</span>
      <Button size="icon" variant="ghost" className="size-9 shrink-0" aria-label="下一段" disabled={page === pages.length - 1} onClick={() => goTo(page + 1)}><ChevronRight /></Button>
    </div>}
    <div ref={pane} key={revision + ':' + page} className="my-2 max-h-60 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words px-3 text-[15px] leading-[2.5]" lang="en">
      {pages[page].map((token, i) => {
        if (token.type === 'text') return <span key={i}>{token.text}</span>
        const index = positions.get(token.start)!
        const exists = existedSelections.has(selectionKey(token))
        const active = selectedWords.has(index) || phraseRanges.some(r => index >= r.start && index <= r.end)
        return <button key={i} type="button" data-word-index={index} aria-pressed={active} disabled={locked}
          aria-label={token.text + '，第 ' + (index + 1) + ' 个词' + (exists ? '，已收录' : '')}
          title={exists ? token.text + ' · 该位置已收录，再次加入将重新判断词头' : '选择 ' + token.text}
          className={cn('inline-flex max-w-full select-none items-center gap-1 rounded-[6px] px-1.5 py-1 align-baseline leading-6',
            active || selection.highlighted(index) ? 'bg-primary text-primary-foreground' :
              exists ? 'bg-primary/10 text-primary' : 'bg-muted/70 hover:bg-primary/15 hover:text-primary')}
          onPointerDown={event => selection.start(index, event)}
          onPointerEnter={() => selection.enter(index)}
          onClick={event => selection.select(index, event.detail === 0)}>
          <span className="min-w-0 break-all">{token.text}</span>{exists && <Check className="size-3 shrink-0" />}
        </button>
      })}
    </div>
    {!!phrases.length && <p className="caption mb-2 break-words px-3.5 text-primary">已收录短语 · {phrases.map(s => s.text + '（第 ' + ordinal(s.start) + ' 词起）').join(' · ')}</p>}
    {(!!entries.length || selection.anchor !== null) && <div className="space-y-2.5 rounded-b-[14px] border-t bg-primary/[.035] p-3">
      {!!entries.length && <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
        {entries.map(entry => <button key={selectionKey(entry)} data-selection-key={selectionKey(entry)} disabled={locked}
          onClick={() => removeSelection(entry)} title={'取消选择 ' + entry.text + '（第 ' + ordinal(entry.start) + ' 词起）'}
          className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1 text-[13px]">
          <span className="min-w-0 break-words">{entry.text}<span className="ml-1.5 text-xs text-muted-foreground">第 {ordinal(entry.start)} 词</span></span>
          <X className="size-3 shrink-0" />
        </button>)}
      </div>}
      <Button variant="ghost" size="sm" disabled={locked} onClick={() => { selection.reset(); clearSelection() }}>取消选择</Button>
    </div>}
  </section>
})
