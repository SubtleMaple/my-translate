import { useRef } from 'react'
import { FileUp, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { readCorpusFile } from '@/lib/corpusFile'
import { useRecommendationStore } from '@/stores/recommendationStore'
import { CorpusPreview } from './CorpusPreview'
import { CorpusReviewProgress } from './CorpusReviewProgress'

export function CorpusTools() {
  const {
    page, busy, generating, reviewing, importing, readingFile, importError,
    setMode, importFile, cancelImport
  } = useRecommendationStore()
  const field = useRef<HTMLInputElement>(null)
  const ai = page?.corpusMode === 'ai'
  const blocked = !page || importing || (busy && !generating) ||
    (ai && (reviewing || Boolean(page.corpusProgress) || !page.canGenerate))

  return <section id="reading-corpus" tabIndex={-1} aria-label="阅读语料"
    className="sheet scroll-mt-3 space-y-3 p-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/50 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div>
        <h2 className="section-title">阅读语料</h2>
        <p className="caption">TXT、MD、DOCX、文字版 PDF · 最大 16 MiB</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="语料筛选模式" className="h-10 rounded-lg border bg-card px-2 text-sm"
          value={page?.corpusMode || 'local'} disabled={!page || busy || importing || reviewing}
          onChange={e => void setMode(e.target.value === 'ai' ? 'ai' : 'local')}>
          <option value="local">本地筛选</option>
          <option value="ai">AI 精筛</option>
        </select>
        <input type="file" ref={field} hidden
          accept=".txt,.md,.pdf,.docx,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importFile(signal => readCorpusFile(file, signal))
          }} />
        <Button variant="outline" className="px-3" disabled={blocked}
          onClick={() => field.current?.click()}><FileUp />导入语料</Button>
      </div>
    </div>
    {ai && <p className="caption">
      {page?.canGenerate ? '仅发送预筛词表和目标难度，每批最多 40 词，按模型用量计费。' : '请先配置模型，或切回本地筛选。'}
    </p>}
    {importing && <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" />
      {readingFile ? '正在提取文字…' : '正在筛选候选词…'}
      {readingFile && <Button size="sm" variant="ghost" onClick={cancelImport}>取消导入</Button>}
    </div>}
    <CorpusReviewProgress />
    {importError ? <p role="alert" className="text-sm text-destructive">{importError}</p> :
      !importing && page?.corpusNotice && <p role="status" className="caption">{page.corpusNotice}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
      <p className="caption">{page?.corpusCount ? '刷新时优先使用 ' + page.corpusCount + ' 个候选词' : '原文只在本机解析'}</p>
      <CorpusPreview />
    </div>
  </section>
}
