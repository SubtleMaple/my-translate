import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, CircleAlert, Download, FileJson, FolderOpen, Loader2, ShieldCheck, X } from 'lucide-react'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/ui/button'
import type { VocabPart } from '../shared/vocabParts'
import type { SplitMessage } from './split.worker'

declare const __SPLIT_WORKER__: string

type State = SplitMessage | { type: 'idle'; notice?: string }
const startupError = '分卷工具无法启动，请在新版 Edge、Chrome 或 Firefox 中打开完整的 HTML 文件。'

function sizeLabel(bytes: number) {
  if (bytes < 1024) return bytes + ' 字节'
  return bytes < 1024 ** 2 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1024 ** 2).toFixed(2) + ' MiB'
}

function Downloads({ parts, clear }: { parts: VocabPart[]; clear: () => void }) {
  const [requested, setRequested] = useState(new Set<number>())
  const [error, setError] = useState('')
  const total = parts.reduce((sum, part) => sum + part.count, 0)

  function download(part: VocabPart, index: number) {
    setError('')
    try {
      const link = document.createElement('a')
      const url = URL.createObjectURL(part.file)
      // 给浏览器留出接手下载的时间。文件名只由版本、导出时间和卷号组成。
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      link.href = url
      link.download = part.name
      link.click()
      setRequested(current => new Set(current).add(index))
    } catch {
      setError('无法开始下载。请检查浏览器的下载权限后重试。')
    }
  }

  return <section className="sheet px-4 sm:px-6" aria-label="分卷下载">
    <div className="flex flex-wrap items-center justify-between gap-2 py-4">
      <h2 className="section-title" role="status">共 {total.toLocaleString('zh-CN')} 个词条，{parts.length} 卷</h2>
      <Button className="h-11 px-2 text-muted-foreground" variant="ghost" onClick={clear}><X />清除结果</Button>
    </div>
    <ol>
      {parts.map((part, i) => <li key={part.name} className="flex items-center gap-3 border-t py-4">
        <FileJson aria-hidden className="hidden size-6 shrink-0 text-primary sm:block" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">第 {i + 1} 卷</h3>
          <p className="caption mt-1 tabular-nums">{part.count.toLocaleString('zh-CN')} 个词条 · {sizeLabel(part.file.size)}</p>
        </div>
        <Button variant={requested.has(i) ? 'outline' : 'default'} className="h-11 w-[106px] px-2"
          aria-label={'下载第 ' + (i + 1) + ' 卷'} onClick={() => download(part, i)}>
          {requested.has(i) ? <><Check />再次下载</> : <><Download />下载</>}
        </Button>
      </li>)}
    </ol>
    {error && <p role="alert" className="pb-4 text-sm text-destructive">{error}</p>}
    <p className="caption border-t py-4" role="status">
      {requested.size ? `已请求下载 ${requested.size} / ${parts.length} 卷，请在浏览器中确认保存结果。`
        : parts.length === 1 ? '这一卷已包含全部词条，可直接下载并迁入。' : '请逐卷下载，文件名末尾标有卷号和总卷数。'}
    </p>
  </section>
}

function App() {
  const input = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker>()
  const [state, setState] = useState<State>({ type: 'idle' })
  const [dragging, setDragging] = useState(false)
  useEffect(() => () => worker.current?.terminate(), [])

  function stop(next: State) {
    worker.current?.terminate()
    worker.current = undefined
    setState(next)
  }

  function start(file: File) {
    if (worker.current) return
    setState({ type: 'progress', percent: 0 })
    try {
      const url = URL.createObjectURL(new Blob([__SPLIT_WORKER__], { type: 'text/javascript' }))
      let task: Worker
      try { task = new Worker(url) }
      finally { URL.revokeObjectURL(url) }
      worker.current = task
      task.onmessage = (event: MessageEvent<SplitMessage>) => {
        if (task !== worker.current) return
        if (event.data.type === 'progress') setState(event.data)
        else stop(event.data)
      }
      const failed = (event: Event) => {
        event.preventDefault()
        if (task === worker.current) stop({ type: 'error', message: startupError })
      }
      task.onerror = failed
      task.onmessageerror = failed
      task.postMessage(file)
    } catch { stop({ type: 'error', message: startupError }) }
  }

  return <main className="mx-auto w-full max-w-[700px] px-4 pb-10 sm:px-7">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b py-5 sm:py-7">
      <div className="flex items-center gap-2.5 font-semibold tracking-tight">
        <div className="rounded-lg bg-primary p-1 text-primary-foreground"><BrandMark className="size-7" /></div>My Translate
      </div>
      <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
        <ShieldCheck className="size-4" aria-hidden />仅在本机处理
      </span>
    </header>
    <div className="py-6 sm:py-9">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">词库分卷</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">将旧版词库分成每卷不超过 <span className="whitespace-nowrap">16 MiB</span> 的 JSON，保留词条顺序、备注和摘录原文。</p>
    </div>
    <input ref={input} type="file" hidden aria-label="选择旧词库 JSON" accept=".json,application/json" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) start(file)
    }} />
    {state.type === 'ready' ? <Downloads parts={state.parts} clear={() =>
      stop({ type: 'idle', notice: '已清除页面中的分卷。已下载的文件不受影响。' })} />
      : state.type === 'progress' ? <section className="sheet px-6 py-10 text-center" aria-label="分卷进度">
        <Loader2 className="mx-auto size-8 animate-spin text-primary" aria-hidden />
        <p role="status" className="mt-4 text-sm font-medium tabular-nums">{state.percent < 30 ? '正在读取' : '正在校验和分卷'} {state.percent}%</p>
        <progress className="my-5 block h-2 w-full accent-primary" value={state.percent} max={100} aria-label="处理进度" />
        <Button className="h-11" variant="outline" onClick={() => stop({ type: 'idle', notice: '已取消，未生成分卷。' })}>取消分卷</Button>
      </section>
      : <section aria-label="选择文件" className={'sheet flex flex-col items-center gap-3 border-dashed p-6 text-center sm:p-10 ' + (dragging ? 'border-primary bg-accent' : 'border-input')}
          onDragOver={event => { event.preventDefault(); setDragging(true) }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
          onDrop={event => {
            event.preventDefault()
            setDragging(false)
            const files = event.dataTransfer.files
            if (files.length === 1) start(files[0])
            else setState({ type: 'error', message: '请一次选择一个 JSON 文件。' })
          }}>
        <FileJson className="mb-1 size-11 text-primary" strokeWidth={1.4} aria-hidden />
        <Button size="lg" onClick={() => input.current?.click()}><FolderOpen />选择 JSON 词库</Button>
        <p className="caption">支持拖放 · UTF-8 · <span className="whitespace-nowrap">最大 256 MiB</span></p>
        {state.type === 'error' ? <p role="alert" className="flex gap-2 text-left text-sm leading-6 text-destructive">
          <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden />{state.message}
        </p> : state.notice && <p role="status" className="text-sm text-primary">{state.notice}</p>}
      </section>}
    <section className="mt-7 sm:mt-9" aria-label="操作说明">
      <h2 className="section-title">如何迁入预览版</h2>
      <ol className="mt-3 space-y-2.5 text-sm leading-6 text-muted-foreground">
        {['在旧版「生词本」中选择「导出」，格式选 JSON。',
          '在这里选择词库，逐卷下载。请妥善保管原文件和分卷。',
          '打开预览版「设置 → 迁入旧词库」，按编号逐卷预览并确认。已有词条会跳过。'
        ].map((step, i) => <li key={step} className="flex items-start gap-3">
          <span className="mt-0.5 size-5 shrink-0 rounded-full bg-secondary text-center text-xs font-semibold leading-5 text-primary">{i + 1}</span>
          <span>{step}</span>
        </li>)}
      </ol>
    </section>
  </main>
}

const theme = matchMedia('(prefers-color-scheme: dark)')
function updateTheme() { document.documentElement.classList.toggle('dark', theme.matches) }
updateTheme()
theme.addEventListener('change', updateTheme)
// 防止拖到选取区外的 JSON 被浏览器直接打开。
for (const type of ['dragover', 'drop']) window.addEventListener(type, event => event.preventDefault())
createRoot(document.getElementById('root')!).render(<App />)
