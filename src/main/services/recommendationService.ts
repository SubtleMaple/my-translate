import { wordKey } from '../../shared/recommendations'
import {
  CEFR_LEVELS,
  type RecommendationPage,
  type RecommendationPreference,
  type RecommendationRequest,
  type WordRecommendation
} from '../../shared/types'
import {
  getRecommendationState,
  recordFeedback,
  saveRecommendationState,
  undoFeedback
} from '../db/recommendationRepo'
import { activateCorpus } from './recommendations/corpus'
import { abortRecommendations, generateBatch } from './recommendations/generation'
import { requestPlan } from './recommendations/queue'
import { pageFrom, readPage, readSnapshot } from './recommendations/snapshot'

export { abortRecommendations } from './recommendations/generation'
export { importCorpus, setCorpusMode, reviewCorpusWords, removeCorpusWord, removeCorpusWords } from './recommendations/corpus'
export { advanceCorpusReview, pauseCorpusReview, discardCorpusReview } from './recommendations/review'

/** 推荐的唯一生成入口。普通读取不刷新已有批次，显式刷新优先离线组批。 */
export async function getRecommendations(request: RecommendationRequest = {}): Promise<RecommendationPage> {
  const s = readSnapshot()
  const plan = requestPlan(request, s.state, s.ranked.length > 0, s.canGenerate && !s.needsLevel)
  if (plan === 'read') return pageFrom(s)
  if (plan === 'corpus') {
    activateCorpus(s)
    return readPage()
  }
  if (request.modelRevision !== undefined && request.modelRevision !== s.modelRevision) {
    return pageFrom(s, '模型配置已变更，请确认后点击刷新。')
  }
  return generateBatch(s, request.action === 'refresh')
}

/** 过期的卡片即使还在历史缓存中，也不能触发查询或写入新的反馈。 */
export function recommendedLookupTarget(id: string): WordRecommendation {
  const card = readSnapshot().visible.find(item => item.id === id)
  if (!card) throw Error('推荐已过期，请更新后操作')
  return card
}

export function recommendationFeedback(id: string, kind: 'known' | 'skip'): RecommendationPage {
  if (kind !== 'known' && kind !== 'skip') throw Error('反馈类型无效')
  const item = recommendedLookupTarget(id)
  abortRecommendations()
  recordFeedback(item, kind)
  return readPage()
}

export function undoRecommendationFeedback(word: string): RecommendationPage {
  if (typeof word !== 'string' || !word.trim() || word.length > 160) throw Error('反馈单词无效')
  abortRecommendations()
  undoFeedback(wordKey(word))
  return readPage()
}

export async function setRecommendationPreference(patch: RecommendationPreference): Promise<RecommendationPage> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
    Object.keys(patch).some(key => key !== 'coldLevel' && key !== 'difficulty') ||
    (patch.coldLevel === undefined && patch.difficulty === undefined) ||
    (patch.coldLevel !== undefined && !CEFR_LEVELS.includes(patch.coldLevel)) ||
    (patch.difficulty !== undefined && !['easy', 'right', 'hard'].includes(patch.difficulty))) {
    throw Error('推荐难度设置无效')
  }
  abortRecommendations()
  const state = getRecommendationState()
  const change = patch.difficulty === 'easy' ? 1 : patch.difficulty === 'hard' ? -1 : 0
  saveRecommendationState({
    ...state,
    coldLevel: patch.coldLevel ?? state.coldLevel,
    adjustment: patch.coldLevel ? 0 : Math.max(-2, Math.min(2, state.adjustment + change)),
    lastError: ''
  })
  // 只在首次选择起始等级时允许初始化。普通调难度不能重置上一次尝试的限流记录。
  if (patch.coldLevel && !state.coldLevel && state.batchIds === null) return getRecommendations()
  return readPage(patch.difficulty === 'right' ? '已记录，保持当前推荐难度。' : '已记录难度偏好，下次点击刷新时生效。')
}
