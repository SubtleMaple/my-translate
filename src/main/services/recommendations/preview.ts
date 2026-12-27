import type { CorpusCandidate, WordRecommendation } from '../../../shared/types'
import type { CorpusJob, RecommendationState } from '../../../shared/recommendations'
import { mergeReviewed } from '../../llm/corpusReview'
import { corpusCandidate, rankCorpus } from '../corpusRanking'
import { corpusProfile, type Snapshot } from './snapshot'
import { reconcileQueue } from './queue'

type Preview = NonNullable<CorpusJob['preview']>

function cardEvidence(card: WordRecommendation): CorpusCandidate {
  if (card.corpusEvidence) return card.corpusEvidence
  // 历史语料卡只在本地生成的理由中保存了词频。
  const count = Number(/^来自导入语料，文中出现 (\d+) 次。$/.exec(card.reason)?.[1]) || 1
  return { word: card.word, forms: card.forms, count }
}

export function collectPreview(s: Snapshot, selected: Set<string>) {
  const cards = s.queue.filter(card => card.source === 'corpus' && selected.has(card.word))
  const inputs = [
    ...cards.map(cardEvidence),
    ...s.state.corpusPool.filter(item => selected.has(item.word))
  ]
  const preview: Preview = {
    batchIds: Object.fromEntries(cards.map(card => [card.word, card.id])),
    acceptedIndices: [],
    removed: []
  }
  return { inputs, preview }
}

/** 从预览快照中脱离。先删除再导入同一拼写，旧审校结果也不能改写新候选。 */
export function detachPreview(state: RecommendationState, words: Set<string>): RecommendationState {
  const job = state.corpusJob
  if (!job?.preview) return state
  const removed = new Set(job.preview.removed)
  for (const input of job.inputs) if (words.has(input.word)) removed.add(input.word)
  return { ...state, corpusJob: { ...job, preview: { ...job.preview, removed: [...removed] } } }
}

function liveInputs(s: Snapshot, job: CorpusJob, preview: Preview) {
  const originalIds = new Map(Object.entries(preview.batchIds))
  const queued = new Map(s.queue.map(card => [card.word, card.id]))
  const pending = new Set(s.state.corpusPool.map(item => item.word))
  const removed = new Set(preview.removed)
  const skipped = new Set(job.skippedIndices)
  const live = new Set<string>()
  const activeIds = new Set<string>()
  job.inputs.forEach(({ word }, index) => {
    if (skipped.has(index) || removed.has(word)) return
    const id = originalIds.get(word)
    if (id ? queued.get(word) !== id : !pending.has(word)) return
    live.add(word)
    if (id) activeIds.add(id)
  })
  return { live, activeIds, skipped }
}

function retainedCandidates(s: Snapshot, job: CorpusJob, preview: Preview, live: Set<string>, activeIds: Set<string>) {
  const profile = corpusProfile(s)
  const shown = new Set<string>()
  for (const card of s.batch) {
    const destination = activeIds.has(card.id) ? shown : profile.excluded
    for (const form of [card.word, ...card.forms]) destination.add(form)
  }
  for (const item of s.state.corpusPool) {
    if (live.has(item.word)) continue
    for (const form of [item.word, ...(item.forms || [])]) profile.excluded.add(form)
  }
  // 保留本批展示豁免，但仍排除已查词与有反馈的词。
  profile.history = profile.history.map(h => shown.has(h.word) ? { ...h, shownAt: 0 } : h)
  const accepted = new Map<string, CorpusCandidate>()
  job.kept.forEach((item, index) => {
    const original = job.inputs[preview.acceptedIndices[index]].word
    if (live.has(original)) accepted.set(original, item)
  })
  const merged = mergeReviewed([...accepted.values()])
  const eligible = new Map(rankCorpus(merged, profile, s.now).map(item => [item.word, item]))
  // 同一个词头合并到首个仍存在的位置。快照中本批排在储备池之前。
  const retained = new Map<string, CorpusCandidate>()
  for (const original of live) {
    const lemma = accepted.get(original)?.word
    const item = lemma && eligible.get(lemma)
    if (!item) continue
    retained.set(original, item)
    eligible.delete(item.word)
  }
  return retained
}

/** 先按最新快照规划整项变更，调用方再一次性提交词卡、队列、储备池及任务清理。 */
export function planPreviewRevision(s: Snapshot, job: CorpusJob, preview: Preview) {
  const { live, activeIds, skipped } = liveInputs(s, job, preview)
  const retained = retainedCandidates(s, job, preview, live, activeIds)
  const renamed = new Set<string>()
  const cards = s.queue.flatMap(card => {
    const item = retained.get(card.word)
    if (!item || !activeIds.has(card.id)) return []
    if (item.word !== card.word) renamed.add(card.id)
    return [{ ...corpusCandidate(item), id: card.id }]
  })
  const keep = new Set(cards.map(card => card.id))
  const notice = `候选词精筛完成，保留 ${retained.size} 个，移除或合并 ${live.size - retained.size} 个。` +
    (skipped.size ? `另有 ${skipped.size} 个词的审校结果无效，已跳过。` : '')
  const queueIds = s.state.queueIds.filter(id => !activeIds.has(id) || keep.has(id))
  const corpusPool = s.state.corpusPool.flatMap(item => {
    if (!live.has(item.word)) return [item]
    const updated = retained.get(item.word)
    return updated ? [updated] : []
  })
  const state: RecommendationState = {
    ...s.state,
    corpusJob: undefined,
    corpusNotice: notice,
    queueIds,
    currentIds: s.state.currentIds.filter(id => !renamed.has(id) && queueIds.includes(id)),
    corpusPool
  }
  const replacements = new Map(cards.map(card => [card.id, card]))
  const candidates = s.batch.map(card => replacements.get(card.id) ?? card)
  const next = reconcileQueue({ ...s, state, candidates })
  return { state: next.state, cards, shown: next.shown, notice }
}
