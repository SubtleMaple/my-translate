import { useRef, useState } from 'react'
import { AlertCircle, Loader2, NotebookPen, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { VocabEntry } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '@/lib/message'
import { useVocabStore } from '@/stores/vocabStore'
import { VocabDefinition } from './VocabDefinition'
import { VocabSources } from './VocabSources'

function Definition({ entry }: { entry: VocabEntry }) {
  const [retrying, setRetrying] = useState(false)

  async function regenerate() {
    if (retrying) return
    setRetrying(true)
    try {
      await window.api.regenerateDetail(entry.id)
      toast.success('已开始重新生成详情')
    } catch {
      toast.error('重新生成失败，请重试')
    } finally {
      setRetrying(false)
    }
  }

  if (entry.status === 'pending') return <div className="space-y-2 py-1">
    <Skeleton className="h-3 w-3/4" />
    <Skeleton className="h-3 w-full" />
    <p role="status" className="caption flex items-center gap-1.5">
      <Loader2 className="size-3.5 animate-spin" />正在生成音标、释义和例句…
    </p>
  </div>

  if (entry.status === 'failed') return <div role="alert" className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
    <p className="flex max-h-40 items-start gap-2 overflow-y-auto">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />{entry.failReason || '详情生成失败'}
    </p>
    <Button size="sm" variant="outline" disabled={retrying} onClick={() => void regenerate()}>
      <RefreshCw className={retrying ? 'animate-spin' : ''} />重新生成
    </Button>
  </div>

  return entry.detail ? <VocabDefinition text={entry.detail} /> : <p className="caption">暂无详情内容</p>
}

function Notes({ entry }: { entry: VocabEntry }) {
  const draft = useVocabStore(state => state.drafts.get(entry.id))
  const edit = useVocabStore(state => state.editNote)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const pending = useRef(false)
  const note = draft ?? entry.note
  const dirty = note !== entry.note
  const statusId = 'note-status-' + entry.id

  function change(value: string) {
    setSaveError('')
    edit(entry.id, value === entry.note ? null : value)
  }

  async function commit(action: 'save' | 'delete') {
    if (pending.current || (action === 'save' && !dirty)) return
    pending.current = true
    setBusy(action)
    try {
      if (action === 'save') {
        setSaveError('')
        await window.api.updateVocabNote(entry.id, note)
        edit(entry.id, null, note)
        toast.success('备注已保存')
      } else {
        await window.api.deleteVocab(entry.id)
        edit(entry.id, null)
        setDeleteOpen(false)
        toast.success(entry.word.length <= 28 ? '已删除「' + entry.word + '」' : '词条已删除')
      }
    } catch (error) {
      if (action === 'save') {
        const reason = errorMessage(error, '暂时无法写入，请检查存储空间后重试。')
        setSaveError(reason)
        toast.error('备注保存失败', { description: reason })
      } else toast.error('删除失败，请重试')
    } finally {
      pending.current = false
      setBusy(null)
    }
  }

  return <section className="space-y-2 border-t pt-3">
    <label htmlFor={'note-' + entry.id} className="flex items-center gap-1.5 text-[13px] font-medium">
      <NotebookPen className="size-4" />我的备注
    </label>
    <Textarea id={'note-' + entry.id} value={note} disabled={!!busy} spellCheck={note.length > 10_000 ? false : undefined}
      aria-describedby={dirty ? statusId : undefined}
      onChange={event => change(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void commit('save')
        }
      }}
      placeholder="记录记忆方法或易错点…" aria-label={'为 ' + entry.word + ' 添加备注'}
      className="min-h-20 resize-y rounded-xl bg-background/50 text-sm leading-6 shadow-none" />
    {dirty && (saveError ? <div role="alert" id={statusId} className="space-y-1 text-xs leading-5 text-destructive">
      <p>{saveError} 草稿仍在本次运行中保留。</p>
      {note.includes('\0') && <Button size="sm" variant="outline" onClick={() => change(note.replace(/\0/g, ''))}>移除空字符</Button>}
    </div> : <p id={statusId} className="caption">{busy === 'save' ? '正在保存备注…' : '尚未保存。退出应用前请保存备注。'}</p>)}
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty || !!busy}
        title="Ctrl + Enter 保存" onClick={() => void commit('save')}>
        {busy === 'save' && <Loader2 className="animate-spin" />}保存备注
      </Button>
      {dirty && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => change(entry.note)}>还原</Button>}
      <Dialog open={deleteOpen} onOpenChange={open => { if (!pending.current) setDeleteOpen(open) }}>
        <DialogTrigger asChild>
          <Button size="sm" variant="ghost" disabled={!!busy} className="ml-auto text-destructive hover:text-destructive"><Trash2 />删除</Button>
        </DialogTrigger>
        <DialogContent className="max-w-sm [overflow-wrap:anywhere]">
          <DialogHeader>
            <DialogTitle>删除生词</DialogTitle>
            <DialogDescription>将永久删除「{entry.word}」及它的释义、备注、摘录来源和自测记录。删除后无法恢复。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={!!busy} onClick={() => setDeleteOpen(false)}>取消</Button>
            <Button variant="destructive" disabled={!!busy} onClick={() => void commit('delete')}>
              {busy === 'delete' && <Loader2 className="animate-spin" />}删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  </section>
}

export function VocabDetail({ entry }: { entry: VocabEntry }) {
  return <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
    <VocabSources entry={entry} />
    <Definition entry={entry} />
    <Notes key={entry.id} entry={entry} />
  </div>
}
