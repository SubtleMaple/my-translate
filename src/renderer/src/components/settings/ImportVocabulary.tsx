import { useEffect, useRef, useState } from 'react'
import { FileUp, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { IMPORT_CHUNK_CHARS, IMPORT_MAX_BYTES, type ImportSummary } from '@shared/types'
import { errorMessage } from '@/lib/message'

type Preview = { token: string; summary: ImportSummary }

async function discard(token?: string) {
  if (token) await window.api.finishVocabImport(token, false).catch(() => {})
}

export function ImportVocabulary() {
  const input = useRef<HTMLInputElement>(null)
  const token = useRef<string>()
  const request = useRef(0)
  const [phase, setPhase] = useState<'idle' | 'reading' | 'writing'>('idle')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  useEffect(() => () => {
    request.current++
    void discard(token.current)
  }, [])

  function cancel() {
    if (phase === 'writing') return
    request.current++
    void discard(token.current)
    token.current = undefined
    setPhase('idle')
    setPreview(null)
  }

  async function read(file: File) {
    if (phase !== 'idle') return
    const id = ++request.current
    setPhase('reading')
    setProgress(0)
    setNotice('')
    setError('')
    try {
      if (!file.size) throw Error('所选文件为空，请在原应用中重新导出 JSON 词库。')
      if (file.size > IMPORT_MAX_BYTES) throw Error('文件超过 16 MiB。请先在电脑用随附的「词库分卷」工具拆分，再按顺序导入。')
      const contents = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (!contents.trim()) throw Error('文件为空，请选择 JSON 词库。')
      let offset = 0
      while (offset < contents.length && id === request.current) {
        let end = Math.min(offset + IMPORT_CHUNK_CHARS, contents.length)
        // WebView 经 Java 字符串传递，避免把一个代理对拆成两次请求。
        if (end < contents.length && /[\ud800-\udbff]/.test(contents[end - 1])) end--
        const receipt = await window.api.stageVocabImport({
          token: token.current, offset, text: contents.slice(offset, end), final: end === contents.length
        })
        if (id !== request.current) { void discard(receipt.token); return }
        token.current = receipt.token
        offset = receipt.offset
        setProgress(Math.round(100 * offset / contents.length))
        if (receipt.preview) setPreview({ token: receipt.token, summary: receipt.preview })
      }
    } catch (e) {
      if (id === request.current) {
        void discard(token.current)
        token.current = undefined
        setError(e instanceof TypeError ? '文件编码无效，请使用 UTF-8 格式的 JSON。' : errorMessage(e))
      }
    } finally { if (id === request.current) setPhase('idle') }
  }

  async function commit() {
    if (!preview || phase !== 'idle') return
    setPhase('writing')
    // 已发送的确认不能因离开设置页而被第二个取消操作抢占。
    token.current = undefined
    try {
      const report = await window.api.finishVocabImport(preview.token, true)
      if (!report) throw Error('没有导入词条。')
      setNotice('已导入 ' + report.inserted + ' 个词条，跳过 ' + report.skipped + ' 个重复词。')
    } catch (e) {
      void discard(preview.token)
      setError(errorMessage(e) + ' 请先核对生词本，再决定是否重试。')
    } finally {
      setPreview(null)
      setPhase('idle')
    }
  }

  return <section className="sheet space-y-3 p-4 sm:p-5" aria-labelledby="import-heading">
    <h2 className="section-title" id="import-heading">迁入旧词库</h2>
    <p className="caption">在原应用的生词本导出 JSON，选择文件后先预览。只会添加新词，保留已有词条和备注。</p>
    <input hidden type="file" ref={input} aria-label="选择旧词库 JSON" accept=".json,application/json" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void read(file)
    }} />
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={phase !== 'idle'} onClick={() => input.current?.click()}>
        {phase === 'reading' ? <><Loader2 className="animate-spin" />正在读取 {progress}%</> : <><FileUp />选择 JSON 词库</>}
      </Button>
      {phase === 'reading' && <Button variant="ghost" size="sm" onClick={cancel}>取消</Button>}
    </div>
    {notice && <p role="status" className="text-[13px] text-primary">{notice}</p>}
    {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
    <p className="caption">每份上限 16 MiB。包含词条、原句和摘录次数，不含模型设置、推荐和复习进度。</p>
    <Dialog open={!!preview} onOpenChange={open => { if (!open) cancel() }}>
      {preview && <DialogContent className="max-w-md grid-cols-1 bg-card">
        <DialogHeader>
          <DialogTitle>确认导入词库</DialogTitle>
          <DialogDescription>共 {preview.summary.total} 个词条，将新增 {preview.summary.inserted} 个，跳过 {preview.summary.skipped} 个重复词。</DialogDescription>
        </DialogHeader>
        {!!preview.summary.examples.length && <p className="break-words rounded-lg bg-muted p-3 text-sm">{preview.summary.examples.join(' · ')}</p>}
        {preview.summary.paused > 0 && <p className="text-sm">其中 {preview.summary.paused} 条旧任务尚未完成。导入后可手动重新生成，应用不会自动请求模型。</p>}
        <DialogFooter>
          <Button variant="outline" disabled={phase === 'writing'} onClick={cancel}>取消</Button>
          <Button disabled={!preview.summary.inserted || phase === 'writing'} onClick={() => void commit()}>
            {phase === 'writing' && <Loader2 className="animate-spin" />}确认导入
          </Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
  </section>
}
