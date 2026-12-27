import type { RecommendationPage } from '../../../shared/types'
import {
  RECOMMENDATION_BATCH_SIZE,
  chooseRecommendations,
  eligibleRecommendation,
  isExcludedByHistory,
  wordKey
} from '../../../shared/recommendations'
import { getRecommendationState, saveAnalyses, saveCandidates, saveRecommendationState } from '../../db/recommendationRepo'
import { analyzeVocabulary, generateRecommendations, vocabularyEvidence } from '../../llm/recommendations'
import { pageFrom, readPage, readProfile, type Profile, type Snapshot } from './snapshot'

const ANALYSIS_SIZE = 20
const INITIAL_RETRY_MS = 60_000

function sameProfile(a: Profile, b: Profile): boolean {
  return a.key === b.key &&
    a.modelRevision === b.modelRevision &&
    JSON.stringify(a.state.batchIds) === JSON.stringify(b.state.batchIds)
}

/** 每次跨越网络边界重新检查任务和配置。删除密钥后不再以旧凭证发起后续请求。 */
function currentProfile(start: Profile, signal: AbortSignal): Profile {
  if (signal.aborted) throw Error('推荐生成已取消')
  const latest = readProfile()
  if (!sameProfile(start, latest)) throw Error('词库、模型或推荐偏好已变化，请更新推荐')
  return latest
}

async function generate(start: Snapshot, signal: AbortSignal): Promise<RecommendationPage> {
  for (let i = 0; i < start.missing.length; i += ANALYSIS_SIZE) {
    const batch = start.missing.slice(i, i + ANALYSIS_SIZE)
    const analyses = await analyzeVocabulary(batch, start.settings, signal)
    currentProfile(start, signal)
    saveAnalyses(analyses, start.fingerprints)
  }
  const s = start.missing.length ? currentProfile(start, signal) : start
  const excluded = new Set(s.excluded)
  for (const item of start.batch) {
    for (const form of [item.word, ...item.forms]) excluded.add(wordKey(form))
  }
  const cooling = s.history.filter(h => isExcludedByHistory(h, s.now)).map(h => h.word)
  const generated = await generateRecommendations({
    targetLevel: s.profile.targetLevel,
    topics: s.profile.topics,
    samples: s.sample.slice(0, 40).map(vocabularyEvidence),
    excluded: [...new Set([...excluded, ...cooling])].slice(0, 800),
    discouragedTopics: [...new Set(s.feedback.filter(h => h.kind === 'skip').map(h => h.topic))]
  }, start.settings, signal)
  const latest = currentProfile(start, signal)
  // 推荐提示只含有界样本，收到回复后始终以完整词库和最新查询历史过滤。
  const candidates = generated.map(card => ({ ...card, id: wordKey(card.word) }))
    .filter(card => eligibleRecommendation(card, excluded, latest.history, latest.now))
  const batch = chooseRecommendations(candidates, s.profile, latest.history, latest.now, [], RECOMMENDATION_BATCH_SIZE)
  if (!batch.length) throw Error('模型推荐均已收录、近期见过或难度不合适，请稍后更新')

  saveCandidates(batch, latest.now, {
    ...latest.state, profileKey: start.key, generatedAt: latest.now, lastError: ''
  })
  return readPage()
}

interface Generation {
  start: Profile
  controller: AbortController
  result: Promise<RecommendationPage>
}

let running: Generation | undefined

export function abortRecommendations(): void {
  const task = running
  running = undefined
  task?.controller.abort()
}

/** 相同上下文复用进行中的请求。已取消的任务即使迟到，也不能清除或覆盖后继任务。 */
export function generateBatch(start: Snapshot, manual: boolean): Promise<RecommendationPage> {
  if (running) {
    if (sameProfile(running.start, start)) return running.result
    abortRecommendations()
  }
  if (!manual && start.state.lastAttempt > 0 && start.state.lastAttempt > start.now - INITIAL_RETRY_MS) {
    return Promise.resolve(pageFrom(start))
  }
  saveRecommendationState({ ...start.state, lastAttempt: start.now, lastError: '' })
  const controller = new AbortController()
  const result = generate(start, controller.signal)
    .catch((error: unknown) => {
      if (controller.signal.aborted) return readPage('推荐生成已取消，已有缓存保留。')
      const message = error instanceof Error && error.message ? error.message : '推荐生成失败，请重试'
      saveRecommendationState({ ...getRecommendationState(), lastError: message })
      return readPage(message)
    })
    .finally(() => {
      if (running?.controller === controller) running = undefined
    })
  running = { start, controller, result }
  return result
}
