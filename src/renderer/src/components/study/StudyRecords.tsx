import { useEffect, useState, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import type { StudyPage, StudyQuery } from '@shared/types'
import { ReadingScroll } from '@/components/ReadingScroll'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export const ratings = [[1, '忘了'], [2, '费力想起'], [3, '记得'], [4, '很熟']] as const
type Day = Omit<StudyQuery, 'page'>
const labels = { added: '新增词', reviews: '自评记录', due: '复习安排' }
const descriptions = {
  added: '按收录时间从新到旧排列。迁入的词保留原收录日期。',
  reviews: '按评分时间从新到旧排列，含加练，不计跳过和撤销。',
  due: '按到期时间排列。今天包含此前到期的词，评分后会重新排期。'
}

export function dateLabel(at: number) {
  const d = new Date(at)
  return (d.getMonth() + 1) + '/' + d.getDate()
}

function timeLabel(at: number, start: number) {
  const date = new Date(at)
  const two = (v: number) => String(v).padStart(2, '0')
  return (at < start ? dateLabel(at) + ' ' : '') + two(date.getHours()) + ':' + two(date.getMinutes())
}

function Records({ kind, start }: Day) {
  const [page, setPage] = useState(0)
  const [data, setData] = useState<StudyPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const reload = () => setVersion(v => v + 1)
  useEffect(() => {
    const offReview = window.api.onReviewChanged(reload)
    const offVocab = window.api.onVocabChanged(reload)
    return () => { offReview(); offVocab() }
  }, [])
  useEffect(() => {
    let current = true
    setFailed(false)
    // Leave the current page and its focus in place while the new rows load.
    setLoading(true)
    void window.api.studyPage({ kind, start, page }).then(
      result => {
        if (!current) return
        setData(result)
        setLoading(false)
      },
      () => {
        if (!current) return
        setFailed(true)
        setLoading(false)
      }
    )
    return () => { current = false }
  }, [kind, start, page, version])

  if (failed) return <p role="alert" className="text-sm text-destructive">无法读取明细，请刷新学习概览。
    <button onClick={reload} className="ml-2 underline">重试</button></p>
  if (!data) return <Loader2 role="status" aria-label="正在读取明细" className="mx-auto size-5 animate-spin" />
  if (!data.total) return <p className="caption">当前没有相关记录。</p>
  return <>
    <ReadingScroll label="学习明细" page={data.page} busy={loading} className="overscroll-contain rounded-lg border px-3">
      <ol className="divide-y">
        {data.items.map(({ word, at, rating }, i) => <li key={i} className="flex items-center gap-2 py-2.5">
          <span className="word-headword min-w-0 flex-1 text-base [overflow-wrap:anywhere]" lang="en">{word}</span>
          {rating && <span className="shrink-0 text-xs text-primary">{ratings[rating - 1][1]}</span>}
          <time className="shrink-0 text-xs tabular-nums text-muted-foreground"
            dateTime={new Date(at).toISOString()}>{timeLabel(at, start)}</time>
        </li>)}
      </ol>
    </ReadingScroll>
    <div className="flex items-center justify-between text-xs text-muted-foreground">
      <span aria-live="polite">{loading ? '正在读取…' : '共 ' + data.total + (kind === 'reviews' ? ' 次' : ' 词')}</span>
      {data.pages > 1 && <div className="flex items-center gap-3">
        <Button variant="outline" className="size-9 p-0" disabled={loading || !data.page} onClick={() => setPage(data.page - 1)} aria-label="明细上一页"><ChevronLeft /></Button>
        <span aria-live="polite">{data.page + 1} / {data.pages}</span>
        <Button variant="outline" className="size-9 p-0" disabled={loading || data.page >= data.pages - 1} onClick={() => setPage(data.page + 1)} aria-label="明细下一页"><ChevronRight /></Button>
      </div>}
    </div>
  </>
}

/** 只有打开弹窗才加载明细。关闭后由 Radix 将焦点还给当天的按钮。 */
export function StudyRecords({ kind, start, children }: Day & { children: ReactElement }) {
  return <Dialog>
    <DialogTrigger asChild>{children}</DialogTrigger>
    <DialogContent className="flex max-h-[82vh] max-w-md flex-col gap-3 bg-card">
      <DialogHeader className="pr-4 text-left">
        <DialogTitle>{dateLabel(start)} · {labels[kind]}</DialogTitle>
        <DialogDescription>{descriptions[kind]}</DialogDescription>
      </DialogHeader>
      <Records kind={kind} start={start} />
    </DialogContent>
  </Dialog>
}
