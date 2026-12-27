import type { WindowBounds } from '../shared/types'

export type WindowSize = Pick<WindowBounds, 'width' | 'height'>

export const NORMAL = { minimum: { width: 340, height: 420 }, preferred: { width: 480, height: 684 } }
export const MINIMAL = { minimum: { width: 260, height: 140 }, preferred: { width: 320, height: 240 } }
type Layout = typeof NORMAL

const right = (b: WindowBounds) => b.x + b.width
const bottom = (b: WindowBounds) => b.y + b.height
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const fits = (size: WindowSize, minimum: WindowSize) => size.width >= minimum.width && size.height >= minimum.height

function overlap(a: WindowBounds, b: WindowBounds) {
  return Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y))
}

/** Allow intentional spanning across adjoining screens, but never treat gaps
 * between displays or a taskbar as usable desktop. Check each vertical strip
 * in which the set of displays is constant. */
function covered(bounds: WindowBounds, areas: readonly WindowBounds[]) {
  if (areas.some(area => overlap(bounds, area) === bounds.width * bounds.height)) return true
  if (areas.length < 2) return false
  const sorted = [...areas].sort((a, b) => a.y - b.y)
  const edges = [bounds.x, ...areas.flatMap(area => [area.x, right(area)])]
  return edges.every(x => {
    if (x < bounds.x || x >= right(bounds)) return true
    let end = bounds.y
    for (const area of sorted) {
      if (area.x <= x && x < right(area) && area.y <= end) end = Math.max(end, bottom(area))
    }
    return end >= bottom(bounds)
  })
}

/** Windows may include an invisible resize border in a maximized rectangle.
 * Check the row of title-bar icons before interrupting a maximized session. */
export function titleControlsVisible(bounds: WindowBounds, areas: readonly WindowBounds[]) {
  return covered({ x: right(bounds) - 182, y: bounds.y + 10, width: 170, height: 16 }, areas)
}

/** Both Electron's work areas and BrowserWindow rectangles are in DIP.
 * Pass the primary display first for ties and disconnected saved positions.
 * Pick the monitor using the old footprint, before growing the new window. */
export function fitWindow(
  workAreas: readonly WindowBounds[],
  layout: Layout,
  anchor: WindowBounds | null,
  requested?: WindowSize
): WindowBounds | null {
  const areas = workAreas.filter(a => a.width > 0 && a.height > 0)
  if (!areas.length) return null
  const { minimum, preferred } = layout
  if (anchor && !requested && fits(anchor, minimum) && covered(anchor, areas)) return { ...anchor }

  const feasible = areas.filter(a => fits(a, minimum))
  const candidates = feasible.length ? feasible : areas
  let target = candidates[0]
  let visible = 0
  if (anchor) {
    for (const area of candidates) {
      const areaVisible = overlap(anchor, area)
      if (areaVisible > visible) {
        visible = areaVisible
        target = area
      }
    }
  }

  const size = requested ?? anchor ?? preferred
  const width = Math.max(minimum.width, Math.min(size.width, target.width))
  const height = Math.max(minimum.height, Math.min(size.height, target.height))
  const x = visible && anchor ? anchor.x : target.x + Math.floor((target.width - width) / 2)
  const y = visible && anchor ? anchor.y : target.y + Math.floor((target.height - height) / 2)
  // If even the minimum exceeds every display, prioritize the top-right
  // controls. In particular a short screen must not hide the title bar.
  return {
    width, height,
    x: width > target.width ? right(target) - width : clamp(x, target.x, right(target) - width),
    y: clamp(y, target.y, Math.max(target.y, bottom(target) - height))
  }
}

/** A compact startup has no prior normal window. A user-enlarged compact
 * window already at normal size should keep its dimensions on exit. */
export function modeSize(current: WindowSize, minimal: boolean, previous: WindowSize | null): WindowSize {
  if (minimal) return {
    width: Math.min(current.width, MINIMAL.preferred.width),
    height: Math.min(current.height, MINIMAL.preferred.height)
  }
  if (fits(current, NORMAL.minimum)) return { width: current.width, height: current.height }
  // The round-trip through physical pixels may put the previous normal
  // rectangle a DIP below its minimum. Clamp it instead of losing the size.
  const min = NORMAL.minimum
  const restore = previous && previous.width >= min.width - 1 && previous.height >= min.height - 1
    ? previous : NORMAL.preferred
  return {
    width: Math.max(min.width, restore.width, current.width),
    height: Math.max(min.height, restore.height, current.height)
  }
}
