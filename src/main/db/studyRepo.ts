import type { ReviewRating } from '../../shared/types'
import { rows, visitRows } from './sql'

/** 同一天的加练按实际评分事件计数。跳过、已撤销事件、已删除词条均不参加。 */
export function visitRatings(from: number, to: number, visit: (id: number, at: number, rating: ReviewRating) => void) {
  visitRows(`
    SELECT e.entry_id, json_extract(e.payload,'$.at') AS rated_at, json_extract(e.payload,'$.rating') AS rating
    FROM review_events e JOIN vocabulary v ON e.entry_id=v.id
    WHERE e.reverted=0 AND rating BETWEEN 1 AND 4 AND rated_at BETWEEN ? AND ?
  `, [from, to], ([id, at, rating]) => {
    if (Number.isInteger(at) && Number.isInteger(rating)) visit(Number(id), Number(at), rating as ReviewRating)
  })
}

export function visitAdditions(from: number, to: number, visit: (id: number, at: number) => void) {
  visitRows('SELECT id, created_at FROM vocabulary WHERE created_at BETWEEN ? AND ?', [from, to],
    ([id, at]) => visit(Number(id), Number(at)))
}

export function studyHeadwords(ids: number[]) {
  if (!ids.length) return new Map<number, string>()
  const matches = rows(`SELECT id,CASE WHEN length(word)>160 THEN substr(word,1,159)||'…' ELSE word END
    FROM vocabulary WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
  return new Map(matches.map(([id, word]) => [Number(id), String(word)]))
}
