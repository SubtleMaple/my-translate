import type { VocabSelection, WordSource } from '../../shared/types'

// 每项只保存原文签名和行号。超出上限的来源按签名分组，每组只保留行号范围。
const MAX_POSTINGS = 32_768
const OVERFLOW_BUCKETS = 8192

/** 签名仅用于缩小查询范围。相似文本可能碰撞，命中后必须重新比对完整原文。 */
function signature(text: string): number {
  let value = text.length
  const mix = (at: number) => { value = Math.imul(value ^ text.charCodeAt(at), 16777619) }
  const edge = Math.min(24, text.length)
  const stride = Math.max(1, Math.ceil((text.length - 2 * edge) / 16))
  for (let i = 0; i < edge; i++) mix(i)
  for (let i = edge; i < text.length - edge; i += stride) mix(i)
  for (let i = Math.max(edge, text.length - edge); i < text.length; i++) mix(i)
  return value
}

/** 同一原文中的多个位置只登记一次词条 ID。大多数签名只有一个 ID，免分配 Set。 */
export class ReadingIndex {
  private readonly ids = new Map<number, number | Set<number>>()
  private readonly ranges = new Map<number, { from: number; to: number }>()
  private count = 0
  private last?: { context: string; hits: readonly VocabSelection[] }

  add(id: number, context: string): void {
    if (this.last?.context === context) this.last = undefined
    const key = signature(context)
    const previous = this.ids.get(key)
    if (previous === id || (typeof previous === 'object' && previous.has(id))) return
    if (this.count >= MAX_POSTINGS) {
      const bucket = (key >>> 0) % OVERFLOW_BUCKETS
      const range = this.ranges.get(bucket)
      if (range) {
        range.from = Math.min(id, range.from)
        range.to = Math.max(id, range.to)
      } else this.ranges.set(bucket, { from: id, to: id })
      return
    }
    if (previous === undefined) this.ids.set(key, id)
    else if (typeof previous === 'number') this.ids.set(key, new Set([previous, id]))
    else previous.add(id)
    this.count++
  }

  append(id: number, sources: WordSource[]): void {
    for (const source of sources) {
      if (source?.selection && typeof source.context === 'string') this.add(id, source.context)
    }
  }

  remove(id: number): void {
    this.last = undefined
    // 区间内有删除时仍是候选范围，读取真实行即可跳过空洞。
    for (const [key, ids] of this.ids) {
      if (typeof ids === 'number') {
        if (ids !== id) continue
        this.ids.delete(key)
      } else {
        if (!ids.delete(id)) continue
        if (!ids.size) this.ids.delete(key)
      }
      this.count--
    }
  }

  candidates(context: string) {
    const key = signature(context)
    const match = this.ids.get(key)
    const ids = match === undefined ? [] : typeof match === 'number' ? [match] : [...match]
    const range = this.ranges.get((key >>> 0) % OVERFLOW_BUCKETS)
    return { ids: range ? ids.filter(id => id < range.from || id > range.to) : ids, range }
  }

  recent(context: string): readonly VocabSelection[] | undefined {
    return this.last?.context === context ? this.last.hits : undefined
  }

  /** 一段原文可能重复出现在多行。仅为这类重查询保留最近一份有界结果。 */
  remember(context: string, hits: VocabSelection[]): void {
    if (hits.length >= 8 && hits.length <= 2048 && hits.every(hit => hit.text.length <= 160)) {
      this.last = { context, hits }
    }
  }
}
