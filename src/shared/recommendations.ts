import { CEFR_LEVELS, type CefrLevel, type CorpusCandidate, type CorpusMode, type RecommendationTopic, type VocabEntry, type WordRecommendation, type WordSource } from './types'

type SampleWeight = Pick<VocabEntry, 'id' | 'word' | 'count' | 'createdAt'>
export type RecommendationIndexEntry = SampleWeight & { sources?: Pick<WordSource, 'word' | 'original'>[] }
export type RecommendationSample = SampleWeight & Pick<VocabEntry, 'pos' | 'brief' | 'contextSentence' | 'sources'>

export interface WordAnalysis {
  entryId: number
  lemma: string
  level: CefrLevel
  topic: RecommendationTopic
  confidence: number
  specialist: boolean
}
export interface RecommendationHistory {
  word: string
  kind: '' | 'known' | 'skip'
  topic: RecommendationTopic
  updatedAt: number
  shownAt: number
  lookedUpAt: number
  feedbackWord?: string
}
export interface CorpusJob {
  id: string
  targetLevel: CefrLevel
  inputs: CorpusCandidate[]
  skippedIndices?: number[]
  kept: CorpusCandidate[]
  done: number
  preview?: { batchIds: Record<string, string>; acceptedIndices: number[]; removed: string[] }
}
export interface RecommendationState {
  corpusPool: CorpusCandidate[]
  corpusMode?: CorpusMode
  corpusNotice?: string
  corpusJob?: CorpusJob
  coldLevel: CefrLevel | null
  adjustment: number
  currentIds: string[]
  /** null 表示尚未初始化批次（包括旧版数据）；空数组表示已耗尽的批次。 */
  batchIds: string[] | null
  /** 尚未消费的候选，前 3 个展示；独立于历史候选缓存。 */
  queueIds: string[]
  profileKey: string
  generatedAt: number
  lastAttempt: number
  lastError: string
}
export const DEFAULT_RECOMMENDATION_STATE: RecommendationState = {
  corpusPool: [], coldLevel: null, adjustment: 0, currentIds: [], batchIds: null, queueIds: [], profileKey: '', generatedAt: 0, lastAttempt: 0, lastError: ''
}
export const RECOMMENDATION_BATCH_SIZE = 10
export const VISIBLE_RECOMMENDATIONS = 3
export const DAY = 86_400_000
export const wordKey = (word: string): string => word.trim().toLowerCase().replace(/’/g, "'").replace(/‐/g, '-')

/** 反馈过期与查询/展示冷却互相独立。时间戳 0 表示从未出现过该操作。 */
export function activeFeedback(row: RecommendationHistory, now: number): boolean {
  return row.kind === 'known' || (row.kind === 'skip' && row.updatedAt > now - 90 * DAY)
}

export function isExcludedByHistory(row: RecommendationHistory, now: number, current = false): boolean {
  return activeFeedback(row, now) ||
    (row.lookedUpAt > 0 && row.lookedUpAt > now - 30 * DAY) ||
    (!current && row.shownAt > 0 && row.shownAt > now - 7 * DAY)
}

/** 近期24 + 高频18 + 历史均匀抽样18，补齐到最多60条；频次不等同于难度。 */
export function sampleVocabulary<T extends SampleWeight>(entries: T[]): T[] {
  const recent = [...entries].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
  const frequent = [...entries].sort((a, b) => b.count - a.count || b.createdAt - a.createdAt)
  const sample = new Map<number, T>()
  for (const entry of recent.slice(0, 24)) sample.set(entry.id, entry)
  for (const entry of frequent.slice(0, 18)) sample.set(entry.id, entry)
  for (let i = 0; i < Math.min(18, recent.length); i++) {
    const entry = recent[Math.floor(i * recent.length / Math.min(18, recent.length))]
    sample.set(entry.id, entry)
  }
  for (const entry of recent) {
    if (sample.size >= 60) break
    sample.set(entry.id, entry)
  }
  return [...sample.values()]
}

export function recommendationProfile(entries: SampleWeight[], analyses: WordAnalysis[], state: RecommendationState, now = Date.now()) {
  const byId = new Map(entries.map(e => [e.id, e]))
  const weighted = analyses.filter(a => byId.has(a.entryId)).map(analysis => {
    const entry = byId.get(analysis.entryId)!
    const weight = (entry.createdAt > now - 30 * DAY ? 1.5 : 1) * (1 + Math.min(2, Math.log2(Math.max(1, entry.count))) * 0.15) * (0.5 + analysis.confidence * 0.5)
    return { analysis, weight }
  })
  const common = weighted.filter(a => !a.analysis.specialist)
  const levelSample = common.length >= 3 ? common : weighted
  const ordered = [...levelSample].sort((a, b) => CEFR_LEVELS.indexOf(a.analysis.level) - CEFR_LEVELS.indexOf(b.analysis.level))
  const half = ordered.reduce((n, a) => n + a.weight, 0) / 2
  let sum = 0, estimatedLevel: CefrLevel | null = null
  for (const item of ordered) {
    sum += item.weight
    if (sum >= half) { estimatedLevel = item.analysis.level; break }
  }
  const targetLevel = CEFR_LEVELS[Math.max(0, Math.min(5, CEFR_LEVELS.indexOf(estimatedLevel || state.coldLevel || 'B1') + state.adjustment))]
  const topics = new Map<RecommendationTopic, number>()
  for (const { analysis, weight } of weighted) topics.set(analysis.topic, (topics.get(analysis.topic) || 0) + weight)
  return { estimatedLevel, targetLevel, topics: [...topics].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([topic]) => topic), sampleSize: weighted.length }
}

export function excludedVocabulary(entries: RecommendationIndexEntry[], analyses: WordAnalysis[]): Set<string> {
  const excluded = new Set<string>()
  for (const entry of entries) {
    excluded.add(wordKey(entry.word))
    for (const source of entry.sources ?? []) {
      excluded.add(wordKey(source.original))
      excluded.add(wordKey(source.word))
    }
  }
  for (const analysis of analyses) excluded.add(wordKey(analysis.lemma))
  return excluded
}

export function eligibleRecommendation(item: WordRecommendation, excluded: Set<string>, history: RecommendationHistory[], now: number, current = false): boolean {
  const forms = new Set([item.word, ...item.forms].map(wordKey))
  if ([...forms].some(w => excluded.has(w))) return false
  return !history.some(h => forms.has(h.word) && isExcludedByHistory(h, now, current))
}

/** 本地控制难度距离、领域需求、实用性和同组多样性。词形组只计一次主题反馈。 */
export function chooseRecommendations(
  candidates: WordRecommendation[],
  profile: ReturnType<typeof recommendationProfile>,
  history: RecommendationHistory[],
  now: number,
  chosen: WordRecommendation[] = [],
  limit = VISIBLE_RECOMMENDATIONS
): WordRecommendation[] {
  const skipped = new Map<RecommendationTopic, number>()
  for (const row of history) {
    if (row.kind !== 'skip' || !activeFeedback(row, now)) continue
    if (row.feedbackWord && row.word !== row.feedbackWord) continue
    skipped.set(row.topic, (skipped.get(row.topic) || 0) + 1)
  }
  const target = CEFR_LEVELS.indexOf(profile.targetLevel)
  const ranked = candidates.flatMap(item => {
    const distance = Math.abs(CEFR_LEVELS.indexOf(item.level) - target)
    if (distance > 1) return []
    const topicIndex = profile.topics.indexOf(item.topic)
    const topicBonus = topicIndex >= 0 ? 15 - topicIndex * 3 : item.topic === 'general' ? 8 : 0
    const penalty = Math.min(16, (skipped.get(item.topic) || 0) * 4)
    const score = 50 - distance * 22 + item.utility * 3 + topicBonus - penalty
    return [{ item, score, family: wordKey(item.family), forms: [item.word, ...item.forms].map(wordKey) }]
  })

  const result: WordRecommendation[] = []
  const ids = new Set<string>()
  const families = new Set<string>()
  const spellings = new Set<string>()
  const topics = new Map<RecommendationTopic, number>()
  const append = (item: WordRecommendation) => {
    ids.add(item.id)
    families.add(wordKey(item.family))
    for (const form of [item.word, ...item.forms]) spellings.add(wordKey(form))
    topics.set(item.topic, (topics.get(item.topic) || 0) + 1)
    result.push(item)
  }
  chosen.forEach(append)
  while (result.length < limit) {
    let best: WordRecommendation | undefined
    let highest = -Infinity
    for (const { item, score, family, forms } of ranked) {
      if (ids.has(item.id) || families.has(family) || forms.some(form => spellings.has(form))) continue
      const adjusted = score - (topics.get(item.topic) || 0) * 12
      if (!best || adjusted > highest || (adjusted === highest && item.word.localeCompare(best.word) < 0)) {
        best = item
        highest = adjusted
      }
    }
    if (!best) break
    append(best)
  }
  return result
}
