import { ClipboardPaste, Copy, Loader2, Square, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { TranslationEditor } from './useTranslationEditor'
import { TranslationNotices, statusText } from './TranslationNotices'

export function MinimalTranslation({ editor }: { editor: TranslationEditor }) {
  const { textarea, busy, readOnly, input, output, pasteAndRun, pasting, copy, action,
    toggle, reset, setInput, contextMenu, keyboard, mobile, error, outputWarning, status } = editor

  return <div className="flex h-full min-h-0 flex-col bg-card" onKeyDown={keyboard}>
    <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-background px-2">
      <Button size="icon" variant="ghost" className="size-7 shrink-0" title="粘贴新原文并翻译 (Ctrl+Shift+V)" aria-label="粘贴并翻译" disabled={pasting} onClick={pasteAndRun}><ClipboardPaste /></Button>
      <Button size="sm" className="h-7 gap-1 px-2 text-xs" disabled={!busy && !input.trim()} onClick={action}>{busy && <Square />}{busy ? '停止' : '翻译'}</Button>
      <Button size="icon" variant="ghost" className="size-7 shrink-0" title="清空" aria-label="清空" disabled={!input && !output} onClick={reset}><Trash2 /></Button>
      <div className="min-w-0 flex-1" />
      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!output && !busy} onClick={toggle}>{readOnly ? '原文' : '译文'}</Button>
      <Button size="icon" variant="ghost" className="size-7 shrink-0" title="复制译文" aria-label="复制译文" disabled={!output} onClick={() => void copy()}><Copy /></Button>
    </div>
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {(error || outputWarning || status === 'stopped') && <div className="shrink-0 p-1.5"><TranslationNotices editor={editor} /></div>}
      <label htmlFor="minimal-text" className="flex shrink-0 items-center gap-1 px-3 pt-1 text-[11px] font-medium text-primary">
        {busy && <Loader2 className="size-3 animate-spin" />}{readOnly ? statusText(editor) : '英文原文'}
      </label>
      <Textarea id="minimal-text" ref={textarea} value={readOnly ? output : input} readOnly={readOnly}
        placeholder={readOnly ? '正在等待译文…' : mobile ? '输入或粘贴英文' : '粘贴英文，Ctrl+Enter 翻译'}
        onChange={e => setInput(e.target.value)}
        onPaste={e => {
          if (!readOnly) return
          e.preventDefault()
          const text = e.clipboardData.getData('text')
          if (!text.trim()) { toast.info('剪贴板中没有文本'); return }
          if (text === input) toggle()
          else setInput(text)
        }}
        onContextMenu={contextMenu}
        className="min-h-9 flex-1 resize-none rounded-none border-0 px-3 py-1 leading-relaxed shadow-none focus-visible:ring-0" />
    </div>
  </div>
}
