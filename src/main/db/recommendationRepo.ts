import { randomUUID } from 'node:crypto'
import { CEFR_LEVELS, type WordRecommendation, type WordSource } from '../../shared/types'
import {
  DAY,
  DEFAULT_RECOMMENDATION_STATE,
  RECOMMENDATION_BATCH_SIZE,
  VISIBLE_RECOMMENDATIONS,
  wordKey,
  type RecommendationHistory,
  type RecommendationIndexEntry,
  type RecommendationState,
  type WordAnalysis
} from '../../shared/recommendations'
import { getDb } from './database'
import { mapRows, rows, transaction } from './sql'

/** 全库仅保留用于抽样、词头和原拼写排除的字段。单行读取完就释放其来源语境。 */
export function getRecommendationIndex(): RecommendationIndexEntry[] {
  return mapRows(`
    SELECT id, word, count, created_at, sources FROM vocabulary ORDER BY created_at DESC, id DESC
  `, [], ([id, word, count, createdAt, sources]) => {
    const items = JSON.parse(String(sources || '[]')) as WordSource[]
    return {
      id: Number(id), word: String(word), count: Number(count), createdAt: Number(createdAt),
      sources: items.map(item => ({ original: item.original, word: item.word }))
    }
  })
}

/** 兼容未保存批次或语料池的旧记录。损坏记录不得回退成可触发生成的全新状态。 */
export function getRecommendationState(): RecommendationState {
  const row = rows('SELECT payload FROM recommendation_state WHERE id = 1')[0]
  const defaults = { ...DEFAULT_RECOMMENDATION_STATE, currentIds: [], queueIds: [], corpusPool: [] }
  if (!row) return defaults
  const invalid = () => Error('推荐队列数据异常，已保留原记录')
  let payload: Partial<RecommendationState>
  try { payload = JSON.parse(String(row[0])) }
  catch { throw invalid() }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid()
  const state: RecommendationState = { ...defaults, ...payload }
  const ids = (value: string[]) => Array.isArray(value) && value.every(id => typeof id === 'string')
  if (!ids(state.currentIds) || !ids(state.queueIds) || !Array.isArray(state.corpusPool) ||
    !Number.isFinite(state.lastAttempt) || !Number.isInteger(state.adjustment) || Math.abs(state.adjustment) > 2 ||
    (state.coldLevel !== null && !CEFR_LEVELS.includes(state.coldLevel))) throw invalid()
  if (state.batchIds === null) {
    if (!payload.currentIds || state.queueIds.length) throw invalid()
  } else if (!payload.queueIds || !ids(state.batchIds) || state.batchIds.length > RECOMMENDATION_BATCH_SIZE) {
    throw invalid()
  }
  const job = state.corpusJob
  if (job !== undefined && (!job || typeof job.id !== 'string' || !job.id || !CEFR_LEVELS.includes(job.targetLevel) ||
    !Array.isArray(job.inputs) || !Array.isArray(job.kept) || !Number.isInteger(job.done) ||
    job.done < 0 || job.done > job.inputs.length || job.kept.length > job.done)) throw invalid()
  return state
}

function writeState(state: RecommendationState): void {
  getDb().run('INSERT OR REPLACE INTO recommendation_state (id,payload) VALUES (1,?)', [JSON.stringify(state)])
}

export function saveRecommendationState(state: RecommendationState): void {
  transaction(() => writeState(state))
}

/** 仅查询参与本次画像的代表词。省略 ids 时返回所有缓存，供检查和维护。 */
export function getAnalyses(ids?: number[]): Map<number, { fingerprint: string; analysis: WordAnalysis }> {
  if (ids?.length === 0) return new Map()
  const filter = ids ? ` WHERE entry_id IN (${ids.map(() => '?').join(',')})` : ''
  const data = rows('SELECT entry_id, fingerprint, payload FROM recommendation_analysis' + filter, ids)
  return new Map(data.map(([id, fingerprint, payload]) =>
    [Number(id), { fingerprint: String(fingerprint), analysis: JSON.parse(String(payload)) }]))
}

export function saveAnalyses(analyses: WordAnalysis[], fingerprints: Map<number, string>): void {
  transaction(() => {
    for (const analysis of analyses) {
      const fingerprint = fingerprints.get(analysis.entryId)
      if (!fingerprint) throw Error('分析与当前词库不匹配')
      getDb().run('INSERT OR REPLACE INTO recommendation_analysis (entry_id,fingerprint,payload) VALUES (?,?,?)',
        [analysis.entryId, fingerprint, JSON.stringify(analysis)])
    }
  })
}

export function saveAnalysis(fingerprint: string, analysis: WordAnalysis): void {
  saveAnalyses([analysis], new Map([[analysis.entryId, fingerprint]]))
}

export function getCandidates(ids?: string[]): WordRecommendation[] {
  if (ids?.length === 0) return []
  const filter = ids ? ` WHERE id IN (${ids.map(() => '?').join(',')})` : ''
  return rows('SELECT payload FROM recommendation_candidates' + filter + ' ORDER BY created_at DESC, word_lower ASC', ids)
    .map(([payload]) => JSON.parse(String(payload)))
}

export function getCandidate(id: string): WordRecommendation | null {
  return getCandidates([id])[0] ?? null
}

function writeCard(card: WordRecommendation, now: number): void {
  getDb().run('INSERT OR REPLACE INTO recommendation_candidates (id,word_lower,payload,created_at) VALUES (?,?,?,?)',
    [card.id, wordKey(card.word), JSON.stringify(card), now])
}

function writeShown(items: WordRecommendation[], now: number): void {
  for (const item of items) {
    getDb().run(`INSERT INTO recommendation_history (word_lower,topic,shown_at) VALUES (?,?,?)
      ON CONFLICT(word_lower) DO UPDATE SET shown_at=excluded.shown_at`, [wordKey(item.word), item.topic, now])
  }
}

export function recordShown(items: WordRecommendation[], now: number): void {
  if (items.length) transaction(() => writeShown(items, now))
}

export function saveQueue(state: RecommendationState, shown: WordRecommendation[], now: number): void {
  transaction(() => {
    writeState(state)
    writeShown(shown, now)
  })
}

/** 词卡、队列、首屏展示历史一起提交。新卡凭插入顺序保留，时钟回拨时也不会被历史缓存挤掉。 */
export function saveCandidates(items: Omit<WordRecommendation, 'id'>[], now: number, activateState?: RecommendationState): void {
  if (activateState && (items.length > RECOMMENDATION_BATCH_SIZE ||
    new Set(items.map(item => wordKey(item.word))).size !== items.length)) throw Error('推荐批次无效')
  const candidates = items.map(item => ({ ...item, id: randomUUID() }))
  transaction(() => {
    const db = getDb()
    for (const card of candidates) writeCard(card, now)
    db.run('DELETE FROM recommendation_candidates WHERE created_at < ?', [now - 30 * DAY])
    db.run('DELETE FROM recommendation_candidates WHERE rowid NOT IN (SELECT rowid FROM recommendation_candidates ORDER BY rowid DESC LIMIT 200)')
    db.run('DELETE FROM recommendation_analysis WHERE entry_id NOT IN (SELECT id FROM vocabulary)')
    if (activateState) {
      const ids = candidates.map(card => card.id)
      writeState({ ...activateState, batchIds: ids, queueIds: ids, currentIds: ids.slice(0, VISIBLE_RECOMMENDATIONS) })
      writeShown(candidates.slice(0, VISIBLE_RECOMMENDATIONS), now)
    }
  })
}

/** 可能同时发生词头更名及合并，先释放所有待换拼写再写回，防止 UNIQUE 冲突影响其他卡片。 */
export function saveCorpusRevision(
  state: RecommendationState,
  cards: WordRecommendation[],
  now = Date.now(),
  shown: WordRecommendation[] = []
): void {
  transaction(() => {
    for (const card of cards) getDb().run('DELETE FROM recommendation_candidates WHERE id=?', [card.id])
    for (const card of cards) writeCard(card, now)
    writeState(state)
    writeShown(shown, now)
  })
}

/** 消费和查询/反馈写入必须使用同一 SQL 事务，失败时两者都保留原状。 */
function consumeCandidates(consumed: Set<string>): void {
  const state = getRecommendationState()
  if (state.batchIds === null || !state.queueIds.length) return
  const available = getCandidates(state.batchIds).filter(item =>
    ![item.word, ...item.forms].some(form => consumed.has(wordKey(form))))
  const ids = new Set(available.map(item => item.id))
  const queueIds = state.queueIds.filter(id => ids.has(id))
  if (queueIds.length !== state.queueIds.length) {
    writeState({ ...state, queueIds, currentIds: state.currentIds.filter(id => queueIds.includes(id)) })
  }
}

export function getRecommendationHistory(): RecommendationHistory[] {
  return rows(`SELECT word_lower,kind,topic,updated_at,shown_at,looked_up_at,feedback_word
    FROM recommendation_history ORDER BY updated_at DESC`).map(row => ({
    word: String(row[0]),
    kind: row[1] as RecommendationHistory['kind'],
    topic: row[2] as RecommendationHistory['topic'],
    updatedAt: Number(row[3]),
    shownAt: Number(row[4]),
    lookedUpAt: Number(row[5]),
    feedbackWord: String(row[6])
  }))
}

export function recordLookup(words: string[], now = Date.now()): void {
  const consumed = new Set(words.map(wordKey))
  transaction(() => {
    for (const word of consumed) {
      getDb().run(`INSERT INTO recommendation_history (word_lower,looked_up_at) VALUES (?,?)
        ON CONFLICT(word_lower) DO UPDATE SET looked_up_at=excluded.looked_up_at`, [word, now])
    }
    consumeCandidates(consumed)
  })
}

export function recordFeedback(item: WordRecommendation, kind: 'known' | 'skip', now = Date.now()): void {
  const consumed = new Set([item.word, ...item.forms].map(wordKey))
  transaction(() => {
    for (const word of consumed) {
      getDb().run(`INSERT INTO recommendation_history (word_lower,kind,topic,updated_at,feedback_word) VALUES (?,?,?,?,?)
        ON CONFLICT(word_lower) DO UPDATE SET kind=excluded.kind,topic=excluded.topic,
        updated_at=excluded.updated_at,feedback_word=excluded.feedback_word`, [word, kind, item.topic, now, wordKey(item.word)])
    }
    consumeCandidates(consumed)
  })
}

export function undoFeedback(word: string): void {
  const row = rows('SELECT feedback_word FROM recommendation_history WHERE word_lower=?', [wordKey(word)])[0]
  if (!row?.[0]) return
  // 按同一次反馈的词形组撤销。保留查词记录和已消费的本批余量。
  transaction(() => {
    getDb().run("UPDATE recommendation_history SET kind='',shown_at=0,feedback_word='' WHERE feedback_word=?", [String(row[0])])
  })
}
