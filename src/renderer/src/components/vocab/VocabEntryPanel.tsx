import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { LearningSummary, VocabViewEntry } from '@shared/types'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useVocabStore } from '@/stores/vocabStore'
import { LearningInfo } from './LearningInfo'
import { VocabDetail } from './VocabDetail'

// An inline panel shares its card's evaluation time. A separate dialog may
// outlive the filtered result and therefore owns its own learning snapshot.
type PanelProps = { id: number } & (
  | { dialog: true; learning?: never }
  | { dialog?: false; learning: LearningSummary }
)

export function VocabEntryPanel({ id, dialog = false, learning }: PanelProps) {
  const [entry, setEntry] = useState<VocabViewEntry | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let serial = 0
    const active = () => useVocabStore.getState()[dialog ? 'selectedId' : 'expandedId'] === id
    async function read() {
      const request = ++serial
      try {
        const result = await window.api.getVocabViewEntry(id)
        if (request !== serial || !active()) return
        if (!result.entry) {
          if (dialog) useVocabStore.getState().selectEntry(null)
          else useVocabStore.setState({ expandedId: null })
          return
        }
        setEntry(result.entry)
        setFailed(false)
      } catch {
        if (request === serial && active()) setFailed(true)
      }
    }
    void read()
    const offVocab = window.api.onVocabChanged(read)
    const offReview = dialog ? window.api.onReviewChanged(read) : undefined
    if (dialog) window.addEventListener('focus', read)
    return () => {
      serial++
      offVocab()
      offReview?.()
      window.removeEventListener('focus', read)
    }
  }, [id, dialog, attempt])

  const pronunciation = [entry?.phonetic, entry?.pos].filter(Boolean).join(' · ')
  return <>
    {dialog ? (
      <DialogHeader className="min-w-0 space-y-1 pr-7 text-left">
        <DialogTitle className="word-headword text-2xl leading-tight">{entry?.word || '词条详情'}</DialogTitle>
        <DialogDescription>{pronunciation || '词义与学习记录'}</DialogDescription>
      </DialogHeader>
    ) : pronunciation && <p className="caption">{pronunciation}</p>}
    {failed && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      词条详情加载失败，请重试。<Button size="sm" variant="outline" onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>重试</Button>
    </div>}
    {!entry && !failed && <Loader2 role="status" aria-label="正在读取词条" className="mx-auto my-4 size-5 animate-spin text-muted-foreground" />}
    {entry && <>
      {entry.brief && <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-6">{entry.brief}</p>}
      <LearningInfo learning={learning ?? entry.learning} />
      <VocabDetail entry={entry} />
    </>}
  </>
}
