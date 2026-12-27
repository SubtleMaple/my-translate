import { useRef } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useVocabStore } from '@/stores/vocabStore'
import { VocabEntryPanel } from './VocabEntryPanel'

export function VocabEntryDialog() {
  const id = useVocabStore(s => s.selectedId)
  const origin = useRef<Element | null>(null)
  return <Dialog open={id !== null} onOpenChange={open => { if (!open) useVocabStore.getState().selectEntry(null) }}>
    <DialogContent className="max-w-2xl grid-cols-1 bg-card [overflow-wrap:anywhere]"
      onOpenAutoFocus={event => {
        event.preventDefault()
        origin.current = document.activeElement
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
      }}
      onCloseAutoFocus={event => {
        event.preventDefault()
        const previous = origin.current
        if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected && previous !== document.body) {
          previous.focus({ preventScroll: true })
        } else {
          const target = window.api.platform === 'android' ? '刷新记忆状态' : '搜索生词'
          document.querySelector<HTMLElement>('[aria-label="' + target + '"]')?.focus({ preventScroll: true })
        }
      }}>
      {id !== null && <VocabEntryPanel key={id} id={id} dialog />}
    </DialogContent>
  </Dialog>
}
