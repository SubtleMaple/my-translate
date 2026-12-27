export interface CloudWord { id: number; word: string; fontSize: number }
export interface WordMeasure { width: number; ascent: number; descent: number; left: number }
export interface PlacedWord extends CloudWord {
  x: number; y: number; width: number; height: number; textX: number; baseline: number
}
export interface CloudLayout { placed: PlacedWord[]; unplaced: number[] }

const CELL = 4
const MARGIN = 4
const MIN_SIZE = 14
const ANGLE = Math.PI * (3 - Math.sqrt(5))
const cells = (n: number) => Math.ceil(n / CELL)

function measurable(m: WordMeasure) {
  return [m.width, m.left, m.ascent, m.descent].every(Number.isFinite) &&
    m.width > 0 && m.ascent > 0 && m.descent >= 0
}

/** CSS pixel rectangles share a single occupancy grid. A failed probe allocates
 * no buckets or strings, even on a narrow screen with hundreds of candidates.
 */
function board(cols: number, rows: number) {
  const occupied = new Uint8Array(cols * rows)
  const probes = Math.min(1600, Math.max(240, Math.ceil(cols * rows / 18)))
  const offsets = Array.from({ length: probes }, (_, i) => {
    const radius = Math.sqrt(i / probes) * 0.7
    return { x: Math.cos(i * ANGLE) * radius, y: Math.sin(i * ANGLE) * radius }
  })

  function claim(x: number, y: number, w: number, h: number) {
    for (let row = y; row < y + h; row++) {
      const first = row * cols + x
      for (let i = first; i < first + w; i++) if (occupied[i]) return false
    }
    for (let row = y; row < y + h; row++) {
      const first = row * cols + x
      occupied.fill(1, first, first + w)
    }
    return true
  }

  return (w: number, h: number, id: number) => {
    if (w > cols || h > rows) return null
    const phase = (id * ANGLE) % (Math.PI * 2)
    const sin = Math.sin(phase), cos = Math.cos(phase)
    for (const offset of offsets) {
      const x = Math.round((cols - w) / 2 + (offset.x * cos - offset.y * sin) * cols)
      const y = Math.round((rows - h) / 2 + (offset.x * sin + offset.y * cos) * rows)
      if (x < 0 || y < 0 || x + w > cols || y + h > rows) continue
      if (claim(x, y, w, h)) return { x, y }
    }
    return null
  }
}

/** Preserve the rank of the size metric as the canvas shrinks. A phrase that
 * cannot fit even at the minimum font never reduces the size of other words.
 */
export function layoutWordCloud(
  input: CloudWord[], width: number, height: number,
  measure: (word: string, size: number) => WordMeasure, minTarget = 28
): CloudLayout {
  const words = [...new Map(input.map(word => [word.id, word])).values()]
    .sort((a, b) => b.fontSize - a.fontSize || a.id - b.id)
  const placed: PlacedWord[] = []
  const unplaced: number[] = []
  if (![width, height, minTarget].every(Number.isFinite) || width < 40 || height < 40 || width > 16_384 || height > 16_384) {
    return { placed, unplaced: words.map(word => word.id) }
  }
  const cols = Math.floor((width - 2 * MARGIN) / CELL)
  const rows = Math.floor((height - 2 * MARGIN) / CELL)
  const fit = board(cols, rows)
  const possible: CloudWord[] = []
  let area = 0

  for (const item of words) {
    if (!Number.isFinite(item.id) || !Number.isFinite(item.fontSize) || !item.word.trim()) {
      unplaced.push(item.id)
      continue
    }
    const small = measure(item.word, MIN_SIZE)
    if (!measurable(small) || cells(small.width + 12) > cols || cells(small.ascent + small.descent + 8) > rows) {
      unplaced.push(item.id)
      continue
    }
    const normal = measure(item.word, Math.max(MIN_SIZE, item.fontSize))
    if (!measurable(normal)) {
      unplaced.push(item.id)
      continue
    }
    area += Math.max(minTarget, normal.width + 12) * Math.max(minTarget, normal.ascent + normal.descent + 8)
    possible.push(item)
  }

  const scale = Math.min(1, Math.max(0.5, Math.sqrt(width * height * 0.66 / Math.max(1, area))))
  for (const item of possible) {
    const fontSize = MIN_SIZE + Math.max(0, Math.round((item.fontSize - MIN_SIZE) * scale))
    const metrics = measure(item.word, fontSize)
    if (!measurable(metrics)) {
      unplaced.push(item.id)
      continue
    }
    const w = cells(Math.max(minTarget, metrics.width + 12))
    const h = cells(Math.max(minTarget, metrics.ascent + metrics.descent + 8))
    const point = fit(w, h, item.id)
    if (!point) {
      unplaced.push(item.id)
      continue
    }
    const x = point.x * CELL + (width - cols * CELL) / 2
    const y = point.y * CELL + (height - rows * CELL) / 2
    placed.push({
      ...item, fontSize, x, y, width: w * CELL, height: h * CELL,
      textX: x + (w * CELL - metrics.width) / 2 + Math.max(0, metrics.left),
      baseline: y + (h * CELL + metrics.ascent - metrics.descent) / 2
    })
  }
  return { placed, unplaced }
}

/** Roving focus follows physical position rather than placement order. */
export function nearestWord(words: PlacedWord[], current: PlacedWord, key: string) {
  if (key === 'Home') return words[0]
  if (key === 'End') return words[words.length - 1]
  if (key === 'PageUp') return words[words.indexOf(current) - 1]
  if (key === 'PageDown') return words[words.indexOf(current) + 1]
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return undefined
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
  let best: PlacedWord | undefined
  let score = Infinity
  for (const word of words) {
    const x = word.x + word.width / 2 - current.x - current.width / 2
    const y = word.y + word.height / 2 - current.y - current.height / 2
    const forward = sign * (horizontal ? x : y)
    if (forward <= 0) continue
    const side = horizontal ? y : x
    const distance = forward * forward + 3 * side * side
    if (distance < score) {
      score = distance
      best = word
    }
  }
  return best
}
