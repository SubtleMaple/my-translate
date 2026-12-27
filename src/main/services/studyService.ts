import type { ReviewRating, StudyDay, StudyPage, StudyQuery, StudySnapshot } from '../../shared/types'
import { studyHeadwords, visitAdditions, visitRatings } from '../db/studyRepo'
import { getReviewEvidence, getReviewMemories } from '../db/reviewRepo'
import { learningSummary, scheduledDue } from './vocabViewService'
import { reviewInventory } from './reviewEligibility'

const PAGE_SIZE = 30
const HISTORY_DAYS = 28
const SCHEDULE_DAYS = 7
type RecordRef = { id: number; at: number; rating: ReviewRating | null }

/** 构造本地自然日边界。不可用固定 24 小时步长跨越夏令时。 */
function midnight(timestamp: number, offset = 0) {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime()
}

/** 全库的一致快照。仅在用户查看明细时再按页查询词头。 */
export function studySnapshot(now = Date.now()): StudySnapshot {
  const history = Array.from({ length: HISTORY_DAYS }, (_, i): StudyDay => ({
    start: midnight(now, i + 1 - HISTORY_DAYS), added: 0, ratings: { 1: 0, 2: 0, 3: 0, 4: 0 }
  }))
  const days = new Map(history.map(day => [day.start, day]))
  const schedule = Array.from({ length: SCHEDULE_DAYS }, (_, i) => ({ start: midnight(now, i), count: 0 }))
  const nextWeek = midnight(now, SCHEDULE_DAYS)
  const snapshot: StudySnapshot = {
    evaluatedAt: now, nextChangeAt: midnight(now, 1), history, schedule, dueNow: 0, eligible: 0, fresh: 0,
    stages: { unseen: 0, fragile: 0, learning: 0, developing: 0, stable: 0 }
  }

  const memories = getReviewMemories()
  const evidence = getReviewEvidence()
  for (const { id, createdAt, eligible } of reviewInventory()) {
    const day = days.get(midnight(createdAt))
    if (day && createdAt <= now) day.added++
    const summary = learningSummary(memories.get(id) ?? null, evidence.get(id), now)
    snapshot.stages[summary.stage]++
    if (!eligible) continue
    snapshot.eligible++
    if (!summary.hasReview) snapshot.fresh++
    if (summary.due) snapshot.dueNow++
    const due = summary.dueAt
    if (due === null || due >= nextWeek) continue
    if (due > now) snapshot.nextChangeAt = Math.min(snapshot.nextChangeAt, due)
    const bucket = schedule.find((_, i) => due < (schedule[i + 1]?.start ?? nextWeek))
    if (bucket) bucket.count++
  }

  visitRatings(history[0].start, now, (_, at, rating) => {
    const day = days.get(midnight(at))
    if (day) day.ratings[rating]++
  })
  return snapshot
}

/** 词头按页读取。查看某日不重新计算全库熟悉度或把释义、备注带入明细。 */
export function studyPage(query: StudyQuery, now = Date.now()): StudyPage {
  if (!query || !['due', 'added', 'reviews'].includes(query.kind) || !Number.isSafeInteger(query.start) ||
      !Number.isSafeInteger(query.page) || query.page < 0) throw Error('学习明细查询条件无效')
  const { kind, start } = query
  const today = midnight(now)
  const scheduled = kind === 'due'
  const earliest = scheduled ? today : midnight(now, 1 - HISTORY_DAYS)
  const latest = scheduled ? midnight(now, SCHEDULE_DAYS - 1) : today
  if (start !== midnight(start) || start < earliest || start > latest) {
    throw Error('日期已不在当前图表范围，请刷新学习概览。')
  }
  const end = midnight(start, 1)
  const records: RecordRef[] = []
  if (scheduled) {
    const memories = getReviewMemories()
    for (const { id, eligible } of reviewInventory()) {
      const memory = memories.get(id)
      if (!eligible || !memory) continue
      const at = scheduledDue(memory)
      if (at !== null && (start === today || at >= start) && at < end) records.push({ id, at, rating: null })
    }
  } else if (kind === 'reviews') {
    visitRatings(start, Math.min(end - 1, now), (id, at, rating) => records.push({ id, at, rating }))
  } else {
    visitAdditions(start, Math.min(end - 1, now), (id, at) => records.push({ id, at, rating: null }))
  }
  const direction = scheduled ? 1 : -1
  records.sort((a, b) => direction * (a.at - b.at || a.id - b.id))
  const pages = Math.max(1, Math.ceil(records.length / PAGE_SIZE))
  const page = Math.min(query.page, pages - 1)
  const slice = records.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const words = studyHeadwords(slice.map(item => item.id))
  return { page, pages, total: records.length, items: slice.map(({ id, at, rating }) => ({
    word: words.get(id)!, at, rating
  })) }
}
