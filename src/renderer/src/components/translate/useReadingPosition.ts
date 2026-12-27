import { useLayoutEffect, useRef, useState } from 'react'
import type { ReadingDocument } from '@/lib/readingPages'

type Position = { page: number; scrollTop: number; mainTop: number }

// 跟随本次输入的生命周期。切换页面或进入极简时保留位置，改写原文后不再引用旧文章。
const positions = new WeakMap<ReadingDocument, Position>()

export function useReadingPosition(reading: ReadingDocument, revision: number) {
  const pane = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(() => ({ revision, page: positions.get(reading)?.page ?? 0 }))
  const page = cursor.revision === revision ? cursor.page : 0
  useLayoutEffect(() => {
    const node = pane.current
    const main = node?.closest('main')
    if (!node || !main) return
    const saved = positions.get(reading)
    if (saved?.page === page) {
      node.scrollTop = saved.scrollTop
      main.scrollTop = saved.mainTop
    }
    return () => {
      positions.set(reading, { page, scrollTop: node.scrollTop, mainTop: main.scrollTop })
    }
  }, [reading, page])
  function goTo(next: number) {
    if (Number.isInteger(next) && next >= 0 && next < reading.pages.length) setCursor({ revision, page: next })
  }
  return { pane, page, goTo }
}
