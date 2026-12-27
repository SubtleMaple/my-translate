import type { SqlValue } from 'sql.js'
import type { RecommendationSample } from '../../shared/recommendations'
import type { VocabAddResult, VocabEntry, VocabPreview, VocabQuery, VocabStatus, WordSource } from '../../shared/types'
import { getDb } from './database'
import { notePendingRemoval } from './persist'
import { appendReadingSources, parseSources, removeReadingSources } from './readingRepo'
import { removeReviewEntry } from './reviewRepo'
import { mapRows, rows, transaction } from './sql'

const SELECT_COLUMNS = `id, word, phonetic, pos, brief, detail, note, status,
  context_sentence, fail_reason, count, created_at, updated_at, sources`

function toVocabEntry(row: SqlValue[]): VocabEntry {
  const [id, word, phonetic, pos, brief, detail, note, status, context, failure, count, createdAt, updatedAt, sources] = row
  return {
    id: Number(id),
    word: String(word ?? ''),
    phonetic: String(phonetic ?? ''),
    pos: String(pos ?? ''),
    brief: String(brief ?? ''),
    detail: String(detail ?? ''),
    note: String(note ?? ''),
    status: String(status ?? 'pending') as VocabStatus,
    contextSentence: String(context ?? ''),
    failReason: String(failure ?? ''),
    count: Number(count ?? 1),
    createdAt: Number(createdAt),
    updatedAt: Number(updatedAt),
    sources: parseSources(sources)
  }
}

const orderBy = {
  alpha: 'word_lower ASC',
  count: 'count DESC, updated_at DESC, id DESC',
  time: 'created_at DESC, id DESC'
} as const

function searchFilter(search?: string) {
  if (search !== undefined && (typeof search !== 'string' || search.length > 10_000)) throw Error('词库查询条件无效')
  let where = ''
  const params: string[] = []
  if (search) {
    // LIKE 只匹配用户输入的字面文本。来源记录只搜索原词，不能匹配 JSON 的键名。
    const term = `%${search.replace(/[\\%_]/g, match => '\\' + match)}%`
    where = `WHERE word LIKE ? ESCAPE '\\' OR brief LIKE ? ESCAPE '\\'
      OR detail LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM json_each(vocabulary.sources) AS source
        WHERE json_extract(source.value, '$.original') LIKE ? ESCAPE '\\')`
    params.push(term, term, term, term, term)
  }
  return { where, params }
}

export function listVocab(query: VocabQuery = {}): VocabEntry[] {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    (query.sortBy !== undefined && (typeof query.sortBy !== 'string' ||
      !Object.prototype.hasOwnProperty.call(orderBy, query.sortBy)))) throw Error('词库查询条件无效')
  const { where, params } = searchFilter(query.search)
  const order = orderBy[query.sortBy ?? 'time']
  return mapRows(`SELECT ${SELECT_COLUMNS} FROM vocabulary ${where} ORDER BY ${order}`, params, toVocabEntry)
}

/** 搜索仍检查完整原文。在 SQLite 内裁剪摘要，避免解析和跨进程搬运全部来源、长释义与备注。 */
export function listVocabPreviews(search?: string): VocabPreview[] {
  const { where, params } = searchFilter(search)
  return mapRows(`SELECT id, word,
    CASE WHEN length(phonetic) > 96 THEN substr(phonetic, 1, 96) || '…' ELSE phonetic END,
    CASE WHEN length(pos) > 64 THEN substr(pos, 1, 64) || '…' ELSE pos END,
    CASE WHEN length(brief) > 240 THEN substr(brief, 1, 240) || '…' ELSE brief END,
    note <> '', status, count, created_at, updated_at
    FROM vocabulary ${where}`, params, row => {
    const [id, word, phonetic, pos, brief, hasNote, status, count, createdAt, updatedAt] = row
    return {
      id: Number(id), word: String(word), phonetic: String(phonetic ?? ''), pos: String(pos ?? ''),
      brief: String(brief ?? ''), hasNote: Boolean(hasNote), status: String(status ?? 'pending') as VocabStatus,
      count: Number(count ?? 1), createdAt: Number(createdAt), updatedAt: Number(updatedAt)
    }
  })
}

type ReviewSource = Pick<VocabEntry, 'id' | 'word' | 'brief' | 'status' | 'count' | 'createdAt'>

/** 逐行交给资格规则检查完整简释；避免保留全库长文本。抽样顺序与原始词库最新优先一致。 */
export function projectReviewSources<T>(
  filter: { search?: string } | { ids: number[] }, project: (entry: ReviewSource) => T
): T[] {
  if ('ids' in filter && !filter.ids.length) return []
  const { where, params } = 'ids' in filter
    ? { where: `WHERE id IN (${filter.ids.map(() => '?').join(',')})`, params: filter.ids }
    : searchFilter(filter.search)
  const order = 'ids' in filter ? '' : 'ORDER BY ' + orderBy.time
  return mapRows(`SELECT id, word, brief, status, count, created_at FROM vocabulary ${where} ${order}`,
    params, ([id, word, brief, status, count, created]) => project({
      id: Number(id), word: String(word ?? ''), brief: String(brief ?? ''), status: String(status ?? 'pending') as VocabStatus,
      count: Number(count ?? 1), createdAt: Number(created)
    }))
}

/** 一次仅为即将展示的一道题构建答案快照，无须解析摘录来源。 */
export function getReviewPrompt(id: number) {
  const row = rows('SELECT word, phonetic, pos, brief, detail, note, context_sentence FROM vocabulary WHERE id=?', [id])[0]
  if (!row) return null
  const [word, phonetic, pos, brief, detail, note, contextSentence] = row.map(value => String(value ?? ''))
  return { word, answer: { phonetic, pos, brief, detail, note, contextSentence } }
}

export function getVocabByWord(word: string): VocabEntry | null {
  const row = rows(`SELECT ${SELECT_COLUMNS} FROM vocabulary WHERE word_lower = ?`, [word.trim().toLowerCase()])[0]
  return row ? toVocabEntry(row) : null
}

export function getVocabById(id: number): VocabEntry | null {
  const row = rows(`SELECT ${SELECT_COLUMNS} FROM vocabulary WHERE id = ?`, [id])[0]
  return row ? toVocabEntry(row) : null
}

/** 仅提取代表样本需要的语境与短释，顺序与入参一致。备注、完整详情不进入推荐服务。 */
export function getVocabByIds(ids: number[]): RecommendationSample[] {
  if (!ids.length) return []
  const records = rows(`
    SELECT id, word, count, created_at, pos, brief, context_sentence, sources
    FROM vocabulary WHERE id IN (${ids.map(() => '?').join(',')})
  `, ids)
  const sample = new Map<number, RecommendationSample>()
  for (const [id, word, count, createdAt, pos, brief, context, sources] of records) {
    sample.set(Number(id), {
      id: Number(id), word: String(word), count: Number(count), createdAt: Number(createdAt),
      pos: String(pos), brief: String(brief), contextSentence: String(context),
      sources: parseSources(sources)
    })
  }
  return ids.flatMap(id => sample.get(id) ?? [])
}

export interface VocabDetailPatch {
  phonetic?: string
  pos?: string
  brief?: string
  detail?: string
  status: VocabStatus
  failReason?: string
}

interface Collection {
  word: string
  context: string
  sources: WordSource[]
}

function appendSource(sources: WordSource[], source: WordSource): void {
  const present = sources.some(item =>
    item.original === source.original && item.context === source.context &&
    item.selection?.start === source.selection?.start && item.selection?.end === source.selection?.end)
  if (!present) sources.push(source)
}

function insertEntry(entry: Collection, now: number, patch?: VocabDetailPatch): number {
  const [row] = rows(`
    INSERT INTO vocabulary (word, word_lower, context_sentence, sources, created_at, updated_at,
      phonetic, pos, brief, detail, status, fail_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
  `, [
    entry.word, entry.word.toLowerCase(), entry.context, JSON.stringify(entry.sources), now, now,
    patch?.phonetic ?? '', patch?.pos ?? '', patch?.brief ?? '', patch?.detail ?? '',
    patch?.status ?? 'pending', patch?.failReason ?? ''
  ])
  return Number(row[0])
}

/** 每个归一词头仅写一次。原词形、原句及准确位置共同决定两条来源是否重复。 */
function collect(groups: Map<string, Collection>, detail?: VocabDetailPatch): VocabAddResult {
  const result: VocabAddResult = { added: [], existed: [], addedIds: [] }
  if (!groups.size) return result
  const changed = new Map<number, WordSource[]>()
  transaction(() => {
    const now = Date.now()
    const keys = [...groups.keys()]
    const existing = new Map<string, { id: number; sources: SqlValue }>()
    // 常规摘录至多 50 个目标。内部大批录入分段查询，避免超出 SQLite 绑定参数上限。
    for (let at = 0; at < keys.length; at += 500) {
      const batch = keys.slice(at, at + 500)
      const data = rows(`
        SELECT id, word_lower, sources FROM vocabulary WHERE word_lower IN (${batch.map(() => '?').join(',')})
      `, batch)
      for (const [id, key, sources] of data) existing.set(String(key), { id: Number(id), sources })
    }
    for (const [key, entry] of groups) {
      const previous = existing.get(key)
      if (!previous) {
        const id = insertEntry(entry, now, detail)
        result.addedIds.push(id)
        if (entry.sources.length) changed.set(id, entry.sources)
        result.added.push(entry.word)
        continue
      }
      const sources = parseSources(previous.sources)
      const count = sources.length
      for (const source of entry.sources) appendSource(sources, source)
      getDb().run(
        `UPDATE vocabulary SET count = count + 1, updated_at = ?, sources = COALESCE(?, sources) WHERE id = ?`,
        [now, sources.length === count ? null : JSON.stringify(sources), previous.id]
      )
      if (sources.length !== count) changed.set(previous.id, entry.sources)
      result.existed.push(entry.word)
    }
  })
  for (const [id, sources] of changed) appendReadingSources(id, sources)
  return result
}

export function addVocab(words: string[], contextSentence: string): VocabAddResult {
  const groups = new Map<string, Collection>()
  for (const value of words) {
    const word = value.trim()
    const key = word.toLowerCase()
    if (word && !groups.has(key)) groups.set(key, { word, context: contextSentence, sources: [] })
  }
  return collect(groups)
}

export function addNormalizedVocab(sources: WordSource[], detail?: VocabDetailPatch): VocabAddResult {
  const groups = new Map<string, Collection>()
  for (const source of sources) {
    const word = source.word.trim()
    if (!word) throw Error('词头不能为空')
    const key = word.toLowerCase()
    const group = groups.get(key) ?? { word, context: source.context, sources: [] }
    appendSource(group.sources, source)
    groups.set(key, group)
  }
  return { ...collect(groups, detail), normalized: sources }
}

/** 收藏查词结果是一项独立操作。重复收藏不增加摘录次数，不改来源、详情或备注。 */
export function saveLookupEntry(source: WordSource, detail: VocabDetailPatch): VocabAddResult {
  const [previous] = rows('SELECT word FROM vocabulary WHERE word_lower = ?', [source.word.toLowerCase()])
  if (previous) return { added: [], addedIds: [], existed: [String(previous[0])], normalized: [source] }
  const entry = { word: source.word, context: source.context, sources: [source] }
  const id = transaction(() => insertEntry(entry, Date.now(), detail))
  appendReadingSources(id, entry.sources)
  return { added: [source.word], addedIds: [id], existed: [], normalized: [source] }
}

export function updateVocabNote(id: number, note: string): void {
  transaction(() => {
    const db = getDb()
    db.run('UPDATE vocabulary SET note = ?, updated_at = ? WHERE id = ?', [note, Date.now(), id])
    if (db.getRowsModified() !== 1) throw Error('词条已不存在，无法保存备注。请先复制草稿。')
  })
}

export function deleteVocab(id: number): void {
  const deleted = transaction(() => {
    removeReviewEntry(id)
    getDb().run('DELETE FROM recommendation_analysis WHERE entry_id = ?', [id])
    return rows('DELETE FROM vocabulary WHERE id = ? RETURNING status', [id])[0]
  })
  if (deleted?.[0] === 'pending') notePendingRemoval()
  if (deleted) removeReadingSources(id)
}

// v5 已有字段中的持久值。后续修改文案时须继续识别旧值。导出时也能直接阅读。
const STARTED_DETAIL = '详情请求已启动，若未完成，请先核对模型用量再手动重试。'
const INTERRUPTED_DETAIL = '上次详情请求未完成，可能已计费。已停止自动重发，请核对用量后手动重试。'

/** 启动只读 ID 与请求是否已经启动，轮到该词才解析生成所需语境。 */
function pendingDetails() {
  return mapRows(`
    SELECT id, fail_reason = ? FROM vocabulary WHERE status='pending' ORDER BY created_at DESC, id DESC
  `, [STARTED_DETAIL], ([id, started]) => ({ id: Number(id), started: started === 1 }))
}

export function pendingDetailIds(): number[] {
  return pendingDetails().map(task => task.id)
}

/** 重启后无法确认上次请求是否已由服务端接收。只恢复尚未开始的词，保留已有详情。 */
export function recoverPendingDetails(activeId?: number) {
  const pending = pendingDetails()
  const interrupted = pending.some(task => task.started && task.id !== activeId)
  if (interrupted) {
    transaction(() => {
      getDb().run(`
        UPDATE vocabulary SET status='failed', fail_reason=?, updated_at=?
        WHERE status='pending' AND fail_reason=? AND id IS NOT ?
      `, [INTERRUPTED_DETAIL, Date.now(), STARTED_DETAIL, activeId ?? null])
    })
    notePendingRemoval()
  }
  return { interrupted, waiting: pending.filter(task => !task.started).map(task => task.id) }
}

/** 未启动 → 已启动只允许一次。调用方必须在首次联网前将本次事务严格落盘。 */
export function markDetailStarted(id: number): boolean {
  return transaction(() => {
    const db = getDb()
    db.run("UPDATE vocabulary SET fail_reason=? WHERE id=? AND status='pending' AND fail_reason<>?",
      [STARTED_DETAIL, id, STARTED_DETAIL])
    return db.getRowsModified() === 1
  })
}

/** 只暂停仍待生成的词，保留手动重新生成前已有的释义和笔记。 */
export function pausePendingDetails(reason: string): boolean {
  if (!rows("SELECT 1 FROM vocabulary WHERE status='pending' LIMIT 1").length) return false
  transaction(() => {
    getDb().run("UPDATE vocabulary SET status='failed', fail_reason=?, updated_at=? WHERE status='pending'",
      [reason, Date.now()])
  })
  notePendingRemoval()
  return true
}

export function pendingDetail(id: number): Collection | null {
  const [row] = rows(`
    SELECT word, context_sentence, sources FROM vocabulary WHERE id=? AND status='pending' AND fail_reason<>?
  `, [id, STARTED_DETAIL])
  return row ? { word: String(row[0]), context: String(row[1]), sources: parseSources(row[2]) } : null
}

export function isPending(id: number): boolean {
  return rows("SELECT 1 FROM vocabulary WHERE id=? AND status='pending'", [id]).length > 0
}

/** 手动重新生成只重置状态，已有资料保留至成功回写。 */
export function resetVocabToPending(id: number): boolean {
  return transaction(() => {
    const db = getDb()
    db.run(`UPDATE vocabulary SET status='pending', fail_reason='', updated_at=?
      WHERE id=? AND status <> 'pending'`, [Date.now(), id])
    return db.getRowsModified() === 1
  })
}

function writeDetail(id: number, patch: VocabDetailPatch, pendingOnly: boolean): boolean {
  return transaction(() => {
    const db = getDb()
    db.run(`UPDATE vocabulary SET
      phonetic = COALESCE(?, phonetic), pos = COALESCE(?, pos),
      brief = COALESCE(?, brief), detail = COALESCE(?, detail),
      status = ?, fail_reason = ?, updated_at = ?
      WHERE id = ? ${pendingOnly ? "AND status = 'pending'" : ''}`, [
      patch.phonetic ?? null, patch.pos ?? null, patch.brief ?? null, patch.detail ?? null,
      patch.status, patch.failReason ?? '', Date.now(), id
    ])
    return db.getRowsModified() === 1
  })
}

export function updateVocabDetail(id: number, patch: VocabDetailPatch): void {
  writeDetail(id, patch, false)
}

/** 异步回包只能完成仍处于 pending 的那一行，不能改写后来已生效的详情。 */
export function completePendingDetail(id: number, patch: VocabDetailPatch): boolean {
  const completed = writeDetail(id, patch, true)
  if (completed && patch.status !== 'pending') notePendingRemoval()
  return completed
}
