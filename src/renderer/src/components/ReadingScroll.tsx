import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  label: string
  children: ReactNode
  className: string
  page?: number
  busy?: boolean
}

/** A short passage needs no extra Tab stop. Watch the text as well as its
 * viewport for streaming translation, font changes and newly opened details. */
export function ReadingScroll({ label, children, className, page, busy }: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const previousPage = useRef(page)
  const [scrollable, setScrollable] = useState(false)

  useLayoutEffect(() => {
    const box = viewport.current!
    const measure = () => setScrollable(box.clientHeight > 0 && box.scrollHeight > box.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(content.current!)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const previous = previousPage.current
    previousPage.current = page
    if (previous === undefined || page === undefined || page === previous) return
    const box = viewport.current!
    box.scrollTop = 0
    box.focus({ preventScroll: true })
    box.scrollIntoView({ block: 'nearest' })
  }, [page])

  return <div ref={viewport} role={scrollable ? 'region' : 'group'} aria-label={label} aria-busy={busy}
    tabIndex={scrollable ? 0 : -1}
    className={cn('min-h-0 overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', className)}>
    <div ref={content} className="flow-root">{children}</div>
  </div>
}
