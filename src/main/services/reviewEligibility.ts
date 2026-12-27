import { projectReviewSources } from '../db/vocabRepo'

interface Candidate {
  status: string
  word: string
  brief: string
}

/** 学习概览和实际出题共用资格规则。 */
export function isReviewable<T extends Candidate>(entry: T | null): entry is T {
  return !!entry && entry.status === 'ready' && Boolean(entry.word.trim() && entry.brief.trim())
}

// SQLite trim() 默认只去掉 ASCII 空格，且列表摘要会截断很长的空白前缀。
// 使用完整字符串上的 JS 规则，再只保留抽样与统计所需的数字和标记。
export function reviewInventory(search?: string) {
  return projectReviewSources({ search }, entry => ({
    id: entry.id, count: entry.count, createdAt: entry.createdAt, eligible: isReviewable(entry)
  }))
}

export function reviewableIds(ids: number[]) {
  const values = projectReviewSources({ ids }, entry => isReviewable(entry) ? entry.id : null)
  return new Set(values.filter((id): id is number => id !== null))
}
