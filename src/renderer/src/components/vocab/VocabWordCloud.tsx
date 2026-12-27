import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cloudFontSize, CLOUD_METRICS, LEARNING_LABELS, learningTooltip, STAGE_ORDER } from '@shared/learning'
import type { VocabViewItem } from '@shared/types'
import { Button } from '@/components/ui/button'
import { layoutWordCloud, nearestWord, type CloudWord, type PlacedWord } from '@/lib/wordCloud'
import { useVocabStore } from '@/stores/vocabStore'
import { VocabTagList } from './VocabTagList'

const FONT = "Georgia, 'Times New Roman', 'Microsoft YaHei UI', serif"
const WEIGHT = (size: number) => size >= 26 ? 700 : 400

function layout(words: CloudWord[], width: number, height: number) {
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return []
  const touch = window.api.platform === 'android' || matchMedia('(pointer: coarse)').matches
  return layoutWordCloud(words, width, height, (word, size) => {
    context.font = WEIGHT(size) + ' ' + size + 'px ' + FONT
    const m = context.measureText(word)
    const left = Math.max(0, m.actualBoundingBoxLeft || 0)
    return {
      width: Math.max(m.width, left + (m.actualBoundingBoxRight || 0)),
      ascent: Math.max(size * 0.8, m.actualBoundingBoxAscent || 0),
      descent: Math.max(size * 0.2, m.actualBoundingBoxDescent || 0),
      left
    }
  }, touch ? 40 : 28).placed
}

function CloudLegend() {
  const filter = useVocabStore(s => s.learningFilter)
  const counts = useVocabStore(s => s.stageCounts)
  const apply = useVocabStore(s => s.setLearningFilter)
  return <div className="flex flex-wrap gap-x-1 border-t px-2 py-1 sm:px-3" role="group" aria-label="词云图例">
    {STAGE_ORDER.map(stage => (
      <button key={stage} type="button" data-learning-stage={stage} disabled={!counts[stage]}
        aria-pressed={filter === stage} onClick={() => void apply(filter === stage ? 'all' : stage)}
        className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs enabled:hover:bg-accent disabled:opacity-50 aria-pressed:bg-accent [@media(pointer:coarse)]:min-h-11">
        <span aria-hidden className="learning-ink size-2 rounded-full bg-current" />
        {LEARNING_LABELS[stage]}<span className="tabular-nums text-muted-foreground">{counts[stage]}</span>
      </button>
    ))}
  </div>
}

function useCanvasWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let live = true
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setWidth(Math.floor(entry.contentRect.width)))
    })
    void document.fonts.ready.then(() => { if (live) observer.observe(el) })
    return () => { live = false; cancelAnimationFrame(frame); observer.disconnect() }
  }, [])
  return { ref, width }
}

function CloudCanvas({ width, height, placed, index }: {
  width: number; height: number; placed: PlacedWord[]; index: Map<number, VocabViewItem>
}) {
  const select = useVocabStore(s => s.selectEntry)
  const [focusedId, setFocusedId] = useState<number | null>(null)
  const focusable = placed.some(word => word.id === focusedId) ? focusedId : placed[0]?.id

  function onKey(event: KeyboardEvent<SVGGElement>, word: PlacedWord) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) select(word.id)
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) return
    event.preventDefault()
    const next = nearestWord(placed, word, event.key)
    if (!next) return
    const element = event.currentTarget.ownerSVGElement?.querySelector<SVGGElement>('[data-cloud-entry="' + next.id + '"]')
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block: 'nearest' })
  }

  return <svg role="group" aria-label="可点击词云" aria-describedby="word-cloud-guide" width="100%" height={height}
    viewBox={'0 0 ' + width + ' ' + height} style={{ fontFamily: FONT }}>
    {placed.map(word => {
      const entry = index.get(word.id)!
      return <g key={word.id} className="cloud-word"
        data-cloud-entry={word.id} data-learning-stage={entry.learning.stage} role="button"
        tabIndex={word.id === focusable ? 0 : -1} aria-label={'查看 ' + entry.word + '，' + LEARNING_LABELS[entry.learning.stage]}
        aria-haspopup="dialog" onFocus={() => setFocusedId(word.id)} onClick={() => select(word.id)}
        onKeyDown={event => onKey(event, word)}>
        <title>{learningTooltip(entry)}</title>
        <rect x={word.x} y={word.y} width={word.width} height={word.height} rx={6} />
        <text x={word.textX} y={word.baseline} fontSize={word.fontSize} fontWeight={WEIGHT(word.fontSize)}
          fill="currentColor" style={{ whiteSpace: 'pre' }}>{entry.word}</text>
      </g>
    })}
  </svg>
}

export function VocabWordCloud({ entries }: { entries: VocabViewItem[] }) {
  const metric = useVocabStore(s => s.cloudMetric)
  const { ref, width } = useCanvasWidth()
  const [limit, setLimit] = useState(150)
  const height = Math.min(850, Math.max(240, Math.round(width * 0.58)) + (limit - 150) * 0.85)
  const index = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries])
  const words = useMemo(() => entries
    .map(entry => ({ id: entry.id, word: entry.word, fontSize: cloudFontSize(entry, metric) }))
    .sort((a, b) => b.fontSize - a.fontSize || a.id - b.id), [entries, metric])
  const placed = useMemo(() => width ? layout(words.slice(0, limit), width, height) : [], [words, width, height, limit])

  const remaining = useMemo(() => {
    const shown = new Set(placed.map(word => word.id))
    return entries.filter(entry => !shown.has(entry.id))
  }, [entries, placed])

  return <section className="space-y-3" aria-label="词云视图">
    <div className="sheet overflow-hidden">
      <div ref={ref} className="min-w-0">
        {!!placed.length && <CloudCanvas width={width} height={height} placed={placed} index={index} />}
        {!placed.length && <p className="caption flex min-h-28 items-center justify-center p-4">
          {width ? '词条太长，已放在下方列表中。' : '正在排布词云…'}
        </p>}
      </div>
      <CloudLegend />
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p role="status" className="text-[13px] font-medium tabular-nums">词云展示 {placed.length} / {entries.length} 个词条</p>
        <p id="word-cloud-guide" className="caption relative">
          {CLOUD_METRICS.find(item => item.value === metric)?.label}，颜色表示长期熟悉度。{metric !== 'count' && '未自测采用中性字号。'}
          <span className="sr-only">方向键按位置移动，翻页键按顺序移动，回车或空格键查看释义。</span>
        </p>
      </div>
      {entries.length > limit && limit < 450 && <Button size="sm" variant="outline"
        onClick={() => setLimit(limit + 150)}>增加词云容量</Button>}
    </div>
    {!!width && !!remaining.length && <div className="sheet space-y-3 p-3 sm:p-4">
      <h2 className="section-title">其余 {remaining.length} 个词条</h2>
      <VocabTagList entries={remaining} source="cloud" />
    </div>}
  </section>
}
