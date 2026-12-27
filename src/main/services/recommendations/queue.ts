import type { RecommendationRequest, WordRecommendation } from '../../../shared/types'
import {
  RECOMMENDATION_BATCH_SIZE,
  VISIBLE_RECOMMENDATIONS,
  chooseRecommendations,
  eligibleRecommendation,
  type recommendationProfile,
  type RecommendationHistory,
  type RecommendationState
} from '../../../shared/recommendations'

interface QueueInput {
  state: RecommendationState
  candidates: WordRecommendation[]
  excluded: Set<string>
  history: RecommendationHistory[]
  profile: ReturnType<typeof recommendationProfile>
  now: number
}

function equalIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/**
 * 只从本批未消费队列按原顺序选取可用词。仅旧缓存首次接入时允许搜索历史候选。
 * 队列与新增展示记录交给仓储一起提交。无变化时复用 state，避免重复写盘。
 */
export function reconcileQueue(input: QueueInput) {
  const { state, candidates, excluded, history, profile, now } = input
  const byId = new Map(candidates.map(item => [item.id, item]))
  const eligible = (item: WordRecommendation, current: boolean) =>
    eligibleRecommendation(item, excluded, history, now, current)
  const resolve = (ids: string[]) => [...new Set(ids)].flatMap(id => {
    const item = byId.get(id)
    return item && eligible(item, true) ? [item] : []
  })

  let { batchIds, queueIds } = state
  if (batchIds === null && (state.generatedAt || state.currentIds.length || candidates.length)) {
    const current = resolve(state.currentIds).slice(0, VISIBLE_RECOMMENDATIONS)
    const unused = candidates.filter(card => !state.currentIds.includes(card.id) && eligible(card, false))
    const batch = chooseRecommendations(unused, profile, history, now, current, RECOMMENDATION_BATCH_SIZE)
    batchIds = batch.map(item => item.id)
    queueIds = batchIds
  }

  const queue = resolve(queueIds.filter(id => batchIds?.includes(id)))
  queueIds = queue.map(item => item.id)
  const visible = queue.slice(0, VISIBLE_RECOMMENDATIONS)
  const currentIds = visible.map(item => item.id)
  const changed = state.batchIds !== batchIds || !equalIds(queueIds, state.queueIds) || !equalIds(currentIds, state.currentIds)
  return {
    queue,
    visible,
    state: changed ? { ...state, batchIds, queueIds, currentIds } : state,
    shown: visible.filter(item => !state.currentIds.includes(item.id))
  }
}

/** 付费决策集中于此。next 为旧版兼容读取，空批次 [] 已初始化。 */
export function requestPlan(
  request: RecommendationRequest,
  state: RecommendationState,
  hasCorpus: boolean,
  canGenerate: boolean
): 'read' | 'corpus' | 'model' {
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(request)) ||
    Object.keys(request).some(key => key !== 'action' && key !== 'allowGenerate' && key !== 'modelRevision') ||
    (request.modelRevision !== undefined && (typeof request.modelRevision !== 'string' ||
      !request.modelRevision || request.modelRevision.length > 128)) ||
    (request.action !== undefined && !['current', 'next', 'refresh'].includes(request.action)) ||
    (request.allowGenerate !== undefined && typeof request.allowGenerate !== 'boolean')) {
    throw Error('推荐请求无效')
  }
  if (request.allowGenerate === false || request.action === 'next') return 'read'
  if (request.action === 'refresh') {
    if (hasCorpus) return 'corpus'
  } else if (state.batchIds !== null || state.corpusJob) return 'read'
  return canGenerate ? 'model' : 'read'
}
