import { createHash } from 'node:crypto'

import { getActiveLlm } from '../../../shared/llm'
import {
  DAY,
  activeFeedback,
  excludedVocabulary,
  recommendationProfile,
  sampleVocabulary,
  wordKey,
  type WordAnalysis
} from '../../../shared/recommendations'
import type { RecommendationPage } from '../../../shared/types'
import {
  getAnalyses,
  getCandidates,
  getRecommendationHistory,
  getRecommendationIndex,
  getRecommendationState,
  saveQueue
} from '../../db/recommendationRepo'
import { getVocabByIds } from '../../db/vocabRepo'
import { vocabularyEvidence } from '../../llm/recommendations'
import { modelSession } from '../modelSession'
import { rankCorpus, type CorpusProfile } from '../corpusRanking'
import { reconcileQueue } from './queue'

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** 同一快照只读一次词库、历史和设置。指纹不含 Key、备注、完整释义和临时任务状态。 */
export function readProfile(now = Date.now()) {
  const state = getRecommendationState()
  const { settings, revision: modelRevision } = modelSession()
  const { type, config } = getActiveLlm(settings)
  const modelKey = hash(['recommendations-v1', type, config.baseURL, config.model, config.thinking])
  const entries = getRecommendationIndex()
  const eligible = entries.filter(e => e.word.length <= 160 && /^[A-Za-z][A-Za-z '’‐-]*$/.test(e.word))
  const ids = sampleVocabulary(eligible).map(entry => entry.id)
  const sample = getVocabByIds(ids)
  const cache = getAnalyses(ids)
  const fingerprints = new Map<number, string>()
  const analyses: WordAnalysis[] = []
  const missing = sample.filter(entry => {
    const fingerprint = hash([modelKey, vocabularyEvidence(entry)])
    fingerprints.set(entry.id, fingerprint)
    const cached = cache.get(entry.id)
    if (cached?.fingerprint !== fingerprint) return true
    analyses.push(cached.analysis)
    return false
  })
  const profile = recommendationProfile(sample, analyses, state, now)
  const history = getRecommendationHistory()
  const feedback = history.filter(row => activeFeedback(row, now))
  const excluded = excludedVocabulary(entries, [])
  const key = hash([
    modelKey, [...excluded].sort(),
    sample.map(e => [fingerprints.get(e.id), Math.min(8, e.count), e.createdAt]),
    state.coldLevel, state.adjustment, feedback.map(h => [h.word, h.kind, h.topic])
  ])
  // 追加缓存分析的词头，不能将其加入画像指纹，否则分析成功会误判词库发生改变。
  for (const analysis of analyses) excluded.add(wordKey(analysis.lemma))
  return {
    now, state, settings, modelRevision, sample, fingerprints, missing, history, feedback, profile, excluded, key,
    totalWords: entries.length,
    canGenerate: Boolean(config.apiKey.trim() && config.baseURL.trim() && config.model.trim()),
    needsLevel: sample.length === 0 && !state.coldLevel
  }
}

export type Profile = ReturnType<typeof readProfile>
export type Snapshot = ReturnType<typeof readSnapshot>

export function corpusProfile(s: Profile, excluded = new Set(s.excluded)): CorpusProfile {
  return {
    excluded,
    collected: s.excluded,
    sample: s.sample.map(e => wordKey(e.word)),
    history: s.history,
    targetLevel: s.profile.targetLevel,
    adjustment: s.state.adjustment,
    hasEstimate: Boolean(s.profile.estimatedLevel || s.state.coldLevel)
  }
}

/** 仅这里接入旧缓存并记录新展示。普通操作无须再次读取同一页的状态。 */
export function readSnapshot(now = Date.now()) {
  const s = readProfile(now)
  const candidates = getCandidates(s.state.batchIds ?? undefined)
  const { state, queue, visible, shown } = reconcileQueue({ ...s, candidates })
  if (state !== s.state) saveQueue(state, shown, now)
  const batch = candidates.filter(card => state.batchIds?.includes(card.id))
  const excluded = new Set(s.excluded)
  for (const card of batch) {
    for (const form of [card.word, ...card.forms]) excluded.add(wordKey(form))
  }
  const corpus = corpusProfile(s, excluded)
  const ranked = rankCorpus(state.corpusPool, corpus, now)
  return { ...s, state, batch, queue, visible, corpus, ranked }
}

function guidance(s: Snapshot, stale: boolean): string {
  if (s.visible.some(item => item.source === 'corpus') || s.ranked.length) return ''
  if (s.needsLevel) return '词库依据不足，先选择一个大致难度。'
  if (!s.canGenerate) return '请先配置大模型；已有缓存仍可浏览。'
  if (s.state.lastError) return s.state.lastError
  if (!s.queue.length) return s.state.batchIds === null
    ? '暂无可展示的候选，点击更新推荐。'
    : '本批候选已用完，点击刷新生成新的一批。'
  if (stale) return '词库或偏好已变化，下次刷新时生效。'
  return s.profile.sampleSize < 5 ? '样本较少，这是初步估计。' : ''
}

export function pageFrom(s: Snapshot, message?: string): RecommendationPage {
  const { state, now } = s
  const job = state.corpusJob
  const stale = state.profileKey !== s.key || state.generatedAt < now - 7 * DAY
  return {
    ...s.profile,
    modelRevision: s.modelRevision,
    items: s.visible,
    remainingCount: s.queue.length,
    batchSize: state.batchIds?.length ?? 0,
    totalWords: s.totalWords,
    coldLevel: state.coldLevel,
    adjustment: state.adjustment,
    generatedAt: state.generatedAt,
    stale,
    canGenerate: s.canGenerate,
    needsLevel: s.needsLevel,
    message: message ?? guidance(s, stale),
    corpusMode: state.corpusMode || 'local',
    corpusNotice: state.corpusNotice || '',
    corpusCount: s.ranked.length,
    corpusProgress: job ? {
      id: job.id, skipped: job.skippedIndices?.length || 0, done: job.done, total: job.inputs.length
    } : null,
    corpusPreview: {
      batch: s.queue.filter(item => item.source === 'corpus').map(item => item.word),
      pending: state.corpusPool.map(item => item.word)
    },
    feedback: s.feedback.filter(row => !row.feedbackWord || row.word === row.feedbackWord)
      .flatMap(({ word, kind, topic, updatedAt }) => kind ? [{ word, kind, topic, updatedAt }] : [])
  }
}

export function readPage(message?: string): RecommendationPage {
  return pageFrom(readSnapshot(), message)
}
