import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslateStore, type PhraseRange } from '@/stores/translateStore'

type Drag = { start: number; end: number; x: number; y: number; active: boolean }
const ordered = (a: number, b: number) => ({ start: Math.min(a, b), end: Math.max(a, b) })

/** 两点选取也可用键盘和跨段操作。一次拖动仅提交一个范围，不再触发 click 选词。 */
export function useWordSelection(locked: boolean, revision: number) {
  const addRange = useTranslateStore(s => s.addPhraseRange)
  const toggleWord = useTranslateStore(s => s.toggleWord)
  const [phraseMode, setPhraseMode] = useState(false)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [dragRange, setDragRange] = useState<PhraseRange | null>(null)
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    setAnchor(null)
    if (locked) return
    const cancel = () => { drag.current = null; setDragRange(null) }
    const move = (event: PointerEvent) => {
      const d = drag.current
      if (!d || (!d.active && Math.abs(event.clientX - d.x) + Math.abs(event.clientY - d.y) <= 4)) return
      d.active = true
      setDragRange(ordered(d.start, d.end))
    }
    const up = () => {
      const d = drag.current
      cancel()
      if (d?.active) {
        suppressClick.current = true
        addRange(ordered(d.start, d.end))
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      cancel()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [locked, revision, addRange])

  function start(index: number, event: ReactPointerEvent) {
    suppressClick.current = false
    if (phraseMode || event.button !== 0 || locked || event.pointerType === 'touch' || window.api.platform === 'android') return
    drag.current = { start: index, end: index, x: event.clientX, y: event.clientY, active: false }
  }

  function select(index: number, keyboard: boolean) {
    if (suppressClick.current && !keyboard) { suppressClick.current = false; return }
    if (!phraseMode) { toggleWord(index); return }
    if (anchor === null) { setAnchor(index); return }
    addRange(ordered(anchor, index))
    setAnchor(null)
  }

  return {
    phraseMode, anchor, start, select,
    reset: () => { setAnchor(null); drag.current = null; setDragRange(null) },
    toggleMode: () => { setPhraseMode(!phraseMode); setAnchor(null) },
    enter: (index: number) => { if (drag.current) drag.current.end = index },
    highlighted: (index: number) => index === anchor || (dragRange && index >= dragRange.start && index <= dragRange.end)
  }
}
