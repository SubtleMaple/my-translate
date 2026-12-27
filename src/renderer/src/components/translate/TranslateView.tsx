import { ArrowRight, ArrowDown, Check, ClipboardPaste, Copy, KeyRound, Loader2, Square, X } from 'lucide-react'
import { MAX_READING_LENGTH } from '@shared/types'
import { isConfigured } from '@shared/settingsView'
import { ReadingScroll } from '@/components/ReadingScroll'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsStore } from '@/stores/settingsStore'
import { cn } from '@/lib/utils'
import { WordChips } from './WordChips'
import { MinimalTranslation } from './MinimalTranslation'
import { ReadingLandscape } from './ReadingLandscape'
import { TranslationNotices, openModelSettings, statusText } from './TranslationNotices'
import { useTranslationEditor, type TranslationEditor } from './useTranslationEditor'

function SourcePane({ editor }: { editor: TranslationEditor }) {
  const { textarea, input, setInput, contextMenu, action, mobile, busy, pasting, pasteAndRun, reset } = editor
  const overLimit = input.length > MAX_READING_LENGTH
  return <section className="flex min-w-0 flex-col rounded-t-[14px] p-3.5 focus-within:ring-1 focus-within:ring-inset focus-within:ring-primary/50 min-[400px]:p-4 md:rounded-l-[14px] md:rounded-tr-none" aria-label="英文原文">
    <div className="flex h-7 items-center gap-2">
      <label className="text-sm font-semibold" htmlFor="source-text">英语</label>
      <span className="ml-auto text-xs tabular-nums text-muted-foreground">
        {input.length > 0 ? input.length.toLocaleString() + ' 字符' : mobile ? '长按粘贴' : '右键粘贴'}
      </span>
      {!!input && <button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        title="清空" aria-label="清空" onClick={reset}><X className="size-4" /></button>}
    </div>
    <Textarea ref={textarea} id="source-text" value={input} spellCheck={false} lang="en"
      onChange={event => setInput(event.target.value)} onContextMenu={contextMenu}
      placeholder="在这里输入或粘贴英文…"
      aria-invalid={overLimit}
      className="source-editor my-3 min-h-20 flex-1 resize-y rounded-none border-0 bg-transparent p-0 text-[16px] leading-7 shadow-none focus-visible:ring-0 md:text-[17px]" />
    {overLimit && <p className="mb-2 text-xs text-destructive" role="alert">已超过 10 万字符，请分段输入。原文已保留。</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" size="sm" className="-ml-1.5 gap-1.5 px-1.5 text-primary" disabled={pasting} onClick={pasteAndRun}
        title={mobile ? '粘贴并翻译' : '替换为剪贴板文本并翻译 (Ctrl+Shift+V)'}>
        {pasting ? <Loader2 className="animate-spin" /> : <ClipboardPaste />}粘贴并翻译
      </Button>
      <div className="flex items-center gap-2">
        {!mobile && !busy && <kbd className="hidden text-[11px] text-muted-foreground min-[440px]:inline md:hidden lg:inline">Ctrl + Enter</kbd>}
        <Button size="sm" className="min-w-20 px-4" disabled={!busy && (!input.trim() || overLimit)} onClick={action}>
          {busy ? <><Square />停止翻译</> : <>翻译<ArrowRight /></>}
        </Button>
      </div>
    </div>
  </section>
}

function OutputPane({ editor }: { editor: TranslationEditor }) {
  const { output, status, busy, copy, input, error, showExample } = editor
  const empty = !input.trim()
  return <section className="flex min-w-0 flex-col rounded-b-[14px] border-t bg-primary/[.035] p-3.5 min-[400px]:p-4 md:rounded-bl-none md:rounded-r-[14px] md:border-l md:border-t-0"
    aria-label="中文译文" aria-busy={busy}>
    <div className="flex min-h-7 items-center gap-2">
      <h2 className="text-sm font-semibold text-primary">简体中文</h2>
      <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
        {busy && <Loader2 className="size-3 animate-spin" />}
        {status === 'done' && <Check className="size-3 text-primary" />}
        {status !== 'idle' && statusText(editor)}
      </span>
      <button className="ml-auto grid size-8 place-items-center rounded-lg text-muted-foreground enabled:hover:bg-primary/10 enabled:hover:text-primary disabled:opacity-50"
        onClick={() => void copy()} title="复制译文" aria-label="复制译文" disabled={!output}><Copy className="size-4" /></button>
    </div>
    <div className={cn('mt-2 flex flex-1 flex-col gap-2', empty && 'justify-center')}>
      <TranslationNotices editor={editor} />
      {output ? <ReadingScroll label="译文正文" className="max-h-[48vh]">
        <p className="whitespace-pre-wrap break-words pb-2 pr-1 text-base leading-8 [overflow-wrap:anywhere]">{output}</p>
      </ReadingScroll>
        : !error && status !== 'stopped' && (empty ?
          <div className="flex flex-col items-center gap-1 py-2 text-center">
            <ReadingLandscape />
            <p className="mt-1 text-sm text-muted-foreground">译文会显示在这里</p>
            <button className="flex min-h-8 items-center gap-1 rounded px-2 text-[13px] font-medium text-primary hover:underline"
              onClick={showExample}>试读本地例句<ArrowRight className="size-3.5" /></button>
          </div> :
          <p className="my-3 text-sm text-muted-foreground">{busy ? '正在等待译文…' : '点击翻译，或在下方直接摘词。'}</p>)}
    </div>
  </section>
}

export function TranslateView() {
  const editor = useTranslationEditor()
  const minimal = useSettingsStore(s => s.settings.ui.minimal)
  const configured = useSettingsStore(s => isConfigured(s.settings))
  const model = useSettingsStore(s => s.settings.llm[s.settings.llm.type].model)
  if (minimal) return <MinimalTranslation editor={editor} />

  return <div className="translator page-shell max-w-5xl" onKeyDown={editor.keyboard}>
    <div className="translation-heading flex min-w-0 items-center justify-between gap-3">
      <h1 className="page-title shrink-0">英汉翻译</h1>
      <button className="flex min-h-8 min-w-0 max-w-[58%] items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted hover:text-primary"
        onClick={() => void openModelSettings()} title={configured ? '模型设置 · ' + model : '设置模型'}>
        {configured ? <><span className="size-1.5 shrink-0 rounded-full bg-primary" /><span className="truncate">{model}</span></>
          : <><KeyRound className="size-3.5" />设置模型</>}
      </button>
    </div>
    <div className="translation-panes sheet grid md:min-h-[310px] md:grid-cols-2">
      <SourcePane editor={editor} />
      <OutputPane editor={editor} />
    </div>
    {editor.input.trim() && editor.input.length <= MAX_READING_LENGTH ? <WordChips /> :
      !editor.input.trim() && <p className="caption flex items-start justify-center gap-1.5 px-1">
        <ArrowDown className="mt-0.5 size-3.5 shrink-0" />
        {configured ? editor.mobile ? '输入后轻点单词，或用「选短语」连续摘录。' : '输入后点选单词或拖选短语，即可摘录到生词本。' : '翻译和收录需要模型。试读例句无需联网。'}
      </p>}
  </div>
}
