import type { CorpusJob } from '../../../shared/recommendations'
import type { RecommendationPage } from '../../../shared/types'
import { flushDatabase } from '../../db/persist'
import { getRecommendationState, saveCorpusRevision, saveRecommendationState } from '../../db/recommendationRepo'
import { mergeReviewed, reviewCorpusBatch } from '../../llm/corpusReview'
import { modelSession } from '../modelSession'
import { addCorpusCandidates, initialReviewRevision } from './corpus'
import { planPreviewRevision } from './preview'
import { readPage, readSnapshot } from './snapshot'

const REVIEW_SIZE = 40

interface ReviewRequest {
  id: string
  offset: number
  revision: string | undefined
  controller: AbortController
  result: Promise<RecommendationPage>
}

let pending: ReviewRequest | undefined

export function pauseCorpusReview(id: string): void {
  const request = pending
  if (!request || request.id !== id) return
  pending = undefined
  request.controller.abort()
}

export function discardCorpusReview(id: string): RecommendationPage {
  const state = getRecommendationState()
  if (state.corpusJob?.id === id) {
    pauseCorpusReview(id)
    saveRecommendationState({ ...state, corpusJob: undefined, corpusNotice: '已结束本次精筛。' })
    flushDatabase(false, true)
  }
  return readPage()
}

/** 同步检查最新检查点并写入。网络等待期间的删除、反馈、换批记录必须保留。 */
async function reviewStep(job: CorpusJob, revision: string | undefined, signal: AbortSignal): Promise<RecommendationPage> {
  const batch = job.inputs.slice(job.done, job.done + REVIEW_SIZE)
  if (batch.length) {
    const session = modelSession()
    if (revision !== session.revision) throw Error('模型配置已变更，精筛已暂停。点击继续将使用当前模型。')
    // 本批已发送即保留其有效结果，避免下次继续时重复付费。后续每批仍检查原始版本。
    const reply = await reviewCorpusBatch(batch, job.done, job.targetLevel, session.settings, signal)
    if (signal.aborted) throw Error('精筛已暂停')
    const state = getRecommendationState()
    const latest = state.corpusJob
    if (!latest || latest.id !== job.id || latest.done !== job.done) throw Error('精筛进度已变化，请重新查看')

    const next: CorpusJob = {
      ...latest,
      done: latest.done + batch.length,
      kept: [...latest.kept, ...reply.kept],
      skippedIndices: [...(latest.skippedIndices || []), ...reply.skippedIndices]
    }
    if (latest.preview) {
      next.preview = {
        ...latest.preview,
        acceptedIndices: [...latest.preview.acceptedIndices, ...reply.acceptedIndices]
      }
    }
    saveRecommendationState({ ...state, corpusJob: next })
    flushDatabase(false, true)
    if (next.done < next.inputs.length) return readPage()
  }

  // 最后一批已保存后，应用变更即使失败也可离线重试，不重复向模型付费。
  const s = readSnapshot()
  const completed = s.state.corpusJob
  if (!completed || completed.id !== job.id || completed.done !== completed.inputs.length) {
    throw Error('精筛进度已变化，请重新查看')
  }
  let page: RecommendationPage
  if (completed.preview) {
    const { state, cards, shown, notice } = planPreviewRevision(s, completed, completed.preview)
    saveCorpusRevision(state, cards, s.now, shown)
    page = readPage(notice)
  } else {
    page = addCorpusCandidates(s, mergeReviewed(completed.kept), true)
  }
  flushDatabase(false, true)
  return page
}

/** 一次 RPC 最多发送一批。重复请求共享结果，旧任务绝不能继续驱动新任务。 */
export async function advanceCorpusReview(
  id: string, offset: number, revision = initialReviewRevision(id)
): Promise<RecommendationPage> {
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(offset) || offset < 0) throw Error('精筛进度无效')
  if (pending?.id === id && pending.offset === offset && pending.revision === revision) return pending.result
  flushDatabase(false, true)
  const job = getRecommendationState().corpusJob
  if (!job) return readPage()
  if (job.id !== id) throw Error('精筛任务已更换，请重新查看')
  if (job.done !== offset) return readPage()
  if (pending) throw Error('当前批次正在处理中')

  const controller = new AbortController()
  const result = reviewStep(job, revision, controller.signal).finally(() => {
    if (pending?.controller === controller) pending = undefined
  })
  pending = { id, offset, revision, controller, result }
  return result
}
