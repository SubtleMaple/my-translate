import { randomUUID } from 'node:crypto'

import { MAX_CORPUS_CHARS, MAX_CORPUS_WORDS } from '../../../shared/corpus'
import { RECOMMENDATION_BATCH_SIZE, type CorpusJob } from '../../../shared/recommendations'
import type { CorpusWord, CorpusCandidate, CorpusMode, RecommendationPage } from '../../../shared/types'
import { flushDatabase } from '../../db/persist'
import { saveCandidates, saveQueue, saveRecommendationState } from '../../db/recommendationRepo'
import { corpusCandidate, corpusFamily, corpusTarget, prepareCorpus, rankCorpus } from '../corpusRanking'
import { abortRecommendations } from './generation'
import { collectPreview, detachPreview } from './preview'
import { reconcileQueue } from './queue'
import { pageFrom, readPage, readSnapshot, type Snapshot } from './snapshot'

const POOL_LIMIT = 1200
let startedReview: { id: string; revision: string } | undefined

/** 进程内调用可沿用创建时的版本。恢复磁盘任务必须由调用方显式提供当前页面版本。 */
export function initialReviewRevision(id: string): string | undefined {
  return startedReview?.id === id ? startedReview.revision : undefined
}

function validateMode(mode: CorpusMode): void {
  if (mode !== 'local' && mode !== 'ai') throw Error('筛选模式无效')
}

function validateFrequencies(words: CorpusWord[]): void {
  if (!Array.isArray(words) || words.length > MAX_CORPUS_WORDS) throw Error('语料词频无效')
  if (!words.length) throw Error('没有找到可筛选的英文单词。')
  let total = 0
  for (const entry of words) {
    if (!entry || typeof entry.word !== 'string' || !/^[a-z]{3,32}$/i.test(entry.word) ||
      !Number.isInteger(entry.count) || entry.count < 1) throw Error('语料词频无效')
    total += entry.count
    if (total > MAX_CORPUS_CHARS) throw Error('语料词频无效')
  }
}

function selectedWords(words: string[]): Set<string> {
  if (!Array.isArray(words) || !words.length || words.length > POOL_LIMIT + RECOMMENDATION_BATCH_SIZE ||
    words.some(word => typeof word !== 'string' || !/^[a-z]{3,32}$/.test(word))) throw Error('请选择有效的语料词')
  return new Set(words)
}

export function setCorpusMode(mode: CorpusMode): RecommendationPage {
  validateMode(mode)
  const s = readSnapshot()
  if (s.state.corpusMode === mode) return pageFrom(s)
  const state = { ...s.state, corpusMode: mode }
  saveRecommendationState(state)
  return pageFrom({ ...s, state })
}

/** 仅激活已有的本地候选。离开储备池的词脱离任何仍在进行的旧复筛。 */
export function activateCorpus(s: Snapshot): void {
  const batch = s.ranked.slice(0, RECOMMENDATION_BATCH_SIZE)
  if (!batch.length) return
  abortRecommendations()
  const taken = new Set(batch.map(item => item.word))
  saveCandidates(batch.map(corpusCandidate), s.now, {
    ...detachPreview(s.state, taken),
    corpusPool: s.state.corpusPool.filter(item => !taken.has(item.word)),
    generatedAt: s.now,
    profileKey: s.key,
    lastError: ''
  })
}

/** 本地导入和审校完成共用同一套按词族去重、容量限制及空队列启用规则。 */
export function addCorpusCandidates(s: Snapshot, incoming: CorpusCandidate[], reviewed: boolean): RecommendationPage {
  const existing = s.state.corpusPool
  const forms = (item: CorpusCandidate) => [item.word, ...(item.forms || [])].map(corpusFamily)
  const families = new Set(existing.flatMap(forms))
  const fresh = rankCorpus(incoming, s.corpus, s.now).filter(item => !forms(item).some(form => families.has(form)))
  const additions = fresh.slice(0, Math.max(0, POOL_LIMIT - existing.length))
  const added = additions.length
  const skipped = reviewed ? s.state.corpusJob?.skippedIndices?.length || 0 : 0
  const notice = (reviewed ? 'AI 精筛完成，' : '导入完成，') +
    (added ? `已从语料加入 ${added} 个候选词。` : '没有新增符合当前难度的候选词。') +
    (fresh.length > added ? `语料池已达 ${POOL_LIMIT} 词上限，另有 ${fresh.length - added} 个未加入。` : '') +
    (skipped ? `另有 ${skipped} 个词的审校结果无效，已跳过。` : '')

  const state = {
    ...s.state,
    corpusPool: [...existing, ...additions],
    corpusJob: reviewed ? undefined : s.state.corpusJob,
    corpusNotice: notice
  }
  const ranked = added ? rankCorpus(state.corpusPool, s.corpus, s.now) : s.ranked
  const next = { ...s, state, ranked }
  if (added && !s.queue.length && ranked.length) {
    activateCorpus(next)
    return readPage(notice)
  }
  saveRecommendationState(state)
  return pageFrom(next, notice)
}

function startJob(s: Snapshot, inputs: CorpusCandidate[], preview?: CorpusJob['preview']): RecommendationPage {
  const job = inputs.length ? {
    id: randomUUID(), inputs, targetLevel: corpusTarget(s.corpus, s.now), done: 0, kept: [], preview
  } : undefined
  const state = { ...s.state, corpusJob: job, corpusNotice: job ? '' : '本地预筛后没有新增候选，未调用模型。' }
  saveRecommendationState(state)
  startedReview = job && { id: job.id, revision: s.modelRevision }
  flushDatabase(false, true)
  return pageFrom({ ...s, state })
}

function checkReviewAvailable(s: Snapshot): void {
  if (s.state.corpusJob) throw Error('已有精筛任务，请先继续或结束任务。')
  if (!s.canGenerate) throw Error('使用 AI 精筛前请先配置模型。')
}

export function importCorpus(words: CorpusWord[], mode: CorpusMode = 'local'): RecommendationPage {
  validateMode(mode)
  validateFrequencies(words)
  const grouped = prepareCorpus(words)
  const s = readSnapshot()
  if (mode === 'local') return addCorpusCandidates(s, grouped, false)
  checkReviewAvailable(s)
  const excluded = new Set(s.corpus.excluded)
  for (const item of s.state.corpusPool) {
    for (const form of [item.word, ...(item.forms || [])]) excluded.add(form)
  }
  const inputs = rankCorpus(grouped, { ...s.corpus, excluded }, s.now, true)
  return startJob(s, inputs)
}

export function reviewCorpusWords(words: string[]): RecommendationPage {
  const selected = selectedWords(words)
  const s = readSnapshot()
  checkReviewAvailable(s)
  const { inputs, preview } = collectPreview(s, selected)
  if (!inputs.length) throw Error('所选候选已移出列表，请重新选择。')
  return startJob(s, inputs, preview)
}

export function removeCorpusWord(word: string): RecommendationPage {
  return removeCorpusWords([word])
}

export function removeCorpusWords(words: string[]): RecommendationPage {
  const selected = selectedWords(words)
  const s = readSnapshot()
  const corpusPool = s.state.corpusPool.filter(item => !selected.has(item.word))
  const queueIds = s.queue.filter(item => item.source !== 'corpus' || !selected.has(item.word)).map(card => card.id)
  if (corpusPool.length === s.state.corpusPool.length && queueIds.length === s.queue.length) return pageFrom(s)
  const state = { ...detachPreview(s.state, selected), corpusPool, queueIds }
  const next = reconcileQueue({ ...s, state, candidates: s.batch })
  saveQueue(next.state, next.shown, s.now)
  return pageFrom({ ...s, ...next, ranked: rankCorpus(corpusPool, s.corpus, s.now) })
}
