import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { rows, transaction } from '../src/main/db/sql'
import {
  getAnalyses,
  getCandidates,
  getRecommendationHistory,
  getRecommendationIndex,
  getRecommendationState,
  recordLookup,
  saveCandidates,
  saveRecommendationState
} from '../src/main/db/recommendationRepo'
import { addNormalizedVocab, listVocab } from '../src/main/db/vocabRepo'
import { setFetchImpl } from '../src/main/llm/client'
import {
  abortRecommendations,
  advanceCorpusReview,
  discardCorpusReview,
  getRecommendations,
  importCorpus,
  pauseCorpusReview,
  recommendationFeedback,
  recommendedLookupTarget,
  removeCorpusWord,
  reviewCorpusWords,
  setRecommendationPreference
} from '../src/main/services/recommendationService'
import { reconcileQueue, requestPlan } from '../src/main/services/recommendations/queue'
import { readProfile } from '../src/main/services/recommendations/snapshot'
import { rankCorpus } from '../src/main/services/corpusRanking'
import { updateSettings } from '../src/main/settings'
import { countCorpusWords } from '../src/shared/corpus'
import { DAY, DEFAULT_RECOMMENDATION_STATE, chooseRecommendations, isExcludedByHistory, recommendationProfile, sampleVocabulary } from '../src/shared/recommendations'
import type { RecommendationRequest, WordRecommendation } from '../src/shared/types'

const input = countCorpusWords('gravity timber shelter mineral orbit fossil harvest planet vehicle granite')
const card = (word: string): Omit<WordRecommendation, 'id'> => ({
  word, forms: [word + 's'], family: word, level: 'B1', topic: 'general',
  pos: 'n.', meaning: '合成释义', reason: '测试', utility: 3
})
const completion = (value: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
const recommendation = (word: string) => completion({ recommendations: [{ ...card(word), lemma: word }] })
const keep = (word: string) => completion({ decisions: [{ id: 0, lemma: word, action: 'keep', reason: 'useful', level: 'B1' }] })
function deferred() {
  let resolve!: (response: Response) => void
  const response = new Promise<Response>(fulfil => { resolve = fulfil })
  return { response, resolve }
}

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-queue-'))
  await initDatabase()
})
beforeEach(() => {
  abortRecommendations()
  getDb().run(`
    DELETE FROM vocabulary;
    DELETE FROM recommendation_candidates;
    DELETE FROM recommendation_state;
    DELETE FROM recommendation_history;
    DELETE FROM recommendation_analysis;
  `)
  updateSettings({ llm: { type: 'openai', openai: { apiKey: 'synthetic', model: 'mock', baseURL: 'https://mock.invalid/v1' } } })
  setFetchImpl(async () => { throw Error('本用例不应产生模型请求') })
})
after(() => {
  flushDatabase(true)
  getDb().close()
})

test('共享事务支持同步嵌套，内层失败可独立回滚，外层失败不留子操作或异步结果', () => {
  const db = getDb()
  db.run('CREATE TABLE tx_case(id INTEGER PRIMARY KEY)')
  const add = (id: number) => db.run('INSERT INTO tx_case VALUES (?)', [id])
  const value = transaction(() => {
    add(1)
    assert.throws(() => transaction(() => {
      add(2)
      add(1)
    }), /UNIQUE/)
    transaction(() => add(3))
    return 'ok'
  })
  assert.equal(value, 'ok')
  assert.throws(() => transaction(() => {
    transaction(() => add(4))
    throw Error('rollback')
  }), /rollback/)
  // JS 调用方绕过静态类型时也要拒绝 Promise。
  assert.throws(() => transaction((): unknown => {
    add(5)
    return Promise.resolve()
  }), /异步/)
  assert.deepEqual(rows('SELECT id FROM tx_case WHERE id > :min ORDER BY id', { ':min': 0 }), [[1], [3]])
})

test('付费条件按显式意图判定，异常请求、已用完批次与错误重试不触发隐式生成', async () => {
  const fresh = DEFAULT_RECOMMENDATION_STATE
  assert.equal(requestPlan({}, fresh, false, true), 'model')
  assert.equal(requestPlan({}, { ...fresh, batchIds: [] }, false, true), 'read')
  assert.equal(requestPlan({ action: 'next' }, fresh, true, true), 'read')
  assert.equal(requestPlan({ action: 'refresh', allowGenerate: false }, fresh, true, true), 'read')
  assert.equal(requestPlan({ action: 'refresh' }, fresh, true, false), 'corpus')
  assert.equal(requestPlan({ action: 'refresh' }, fresh, false, false), 'read')
  assert.equal(requestPlan({ action: 'refresh' }, fresh, false, true), 'model')
  let calls = 0
  setFetchImpl(async () => { calls++; return new Response('', { status: 503 }) })
  for (const request of [false, [], null, { action: '' }, { action: null }, { allowGenerate: 0 }, { allowGenerat: false }]) {
    await assert.rejects(getRecommendations(request as RecommendationRequest), /请求无效/)
  }
  assert.equal(calls, 0)
  await setRecommendationPreference({ coldLevel: 'B1' })
  assert.equal(calls, 1)
  const attempt = getRecommendationState().lastAttempt
  await setRecommendationPreference({ difficulty: 'easy' })
  await setRecommendationPreference({ coldLevel: 'B2' })
  await getRecommendations()
  assert.equal(getRecommendationState().lastAttempt, attempt)
  assert.equal(calls, 1)
  await getRecommendations({ action: 'refresh' })
  assert.equal(calls, 2)
})

test('消费顺序去重并拒绝批次外 ID，冷却过期不把已消费候选重新插回', () => {
  const candidates = ['gravity', 'timber', 'shelter', 'orchard'].map(word => ({ ...card(word), id: word }))
  const state = {
    ...DEFAULT_RECOMMENDATION_STATE,
    batchIds: ['gravity', 'timber', 'shelter'],
    queueIds: ['shelter', 'timber', 'orchard', 'shelter']
  }
  const now = 120 * DAY
  const input = { candidates, state, excluded: new Set<string>(), history: [], now, profile: recommendationProfile([], [], state, now) }
  const revised = reconcileQueue(input)
  assert.deepEqual(revised.state.queueIds, ['shelter', 'timber'])
  assert.deepEqual(revised.shown.map(item => item.word), ['shelter', 'timber'])
  assert.equal(reconcileQueue({ ...input, state: revised.state }).state, revised.state)

  const history = { word: 'shelter', kind: '' as const, shownAt: now, lookedUpAt: 0, updatedAt: 0, topic: 'general' as const }
  assert.equal(isExcludedByHistory(history, now + 7 * DAY - 1), true)
  assert.equal(isExcludedByHistory(history, now + 7 * DAY), false)
  assert.equal(isExcludedByHistory(history, now, true), false)
  assert.equal(isExcludedByHistory({ ...history, lookedUpAt: now }, now + 30 * DAY - 1, true), true)
  assert.equal(isExcludedByHistory({ ...history, lookedUpAt: now }, now + 30 * DAY, true), false)
})

test('历史反馈、变体查询和移除后的新展示写入失败时，原队列与历史一起回滚', () => {
  const page = importCorpus(input)
  assert.ok(page.remainingCount >= 4)
  const initial = getRecommendationState()
  const history = getRecommendationHistory()
  const [selected] = page.items
  const db = getDb()
  db.run(`CREATE TEMP TRIGGER no_queue BEFORE INSERT ON recommendation_state
    BEGIN SELECT RAISE(ABORT, 'synthetic state error'); END`)
  try {
    assert.throws(() => recordLookup(['extraform', selected.word]), /state error/)
    assert.throws(() => recommendationFeedback(selected.id, 'known'), /state error/)
    assert.deepEqual(getRecommendationHistory(), history)
    assert.deepEqual(getRecommendationState(), initial)
  } finally { db.run('DROP TRIGGER no_queue') }
  db.run(`CREATE TEMP TRIGGER no_shown BEFORE INSERT ON recommendation_history
    BEGIN SELECT RAISE(ABORT, 'synthetic exposure error'); END`)
  try {
    assert.throws(() => removeCorpusWord(selected.word), /exposure error/)
    assert.deepEqual(getRecommendationHistory(), history)
    assert.deepEqual(getRecommendationState(), initial)
  } finally { db.run('DROP TRIGGER no_shown') }
})

test('过期、隐藏或已查过的推荐卡片不能查询或再次反馈，历史缓存不属于本批', () => {
  const page = importCorpus(input)
  const [first, second] = page.items
  const hidden = getRecommendationState().queueIds[3]
  assert.throws(() => recommendedLookupTarget(hidden), /过期/)
  recordLookup([first.word])
  assert.throws(() => recommendedLookupTarget(first.id), /过期/)
  saveCandidates([card('orchard')], Date.now(), getRecommendationState())
  assert.ok(getCandidates().some(item => item.id === second.id))
  assert.throws(() => recommendationFeedback(second.id, 'skip'), /过期/)
  assert.ok(!getRecommendationHistory().some(row => row.kind === 'skip'))
})

test('取消后立即刷新可独立完成，旧请求释放时不清除新请求的并发合并', async () => {
  saveRecommendationState({ ...getRecommendationState(), coldLevel: 'B1' })
  const old = deferred()
  const next = deferred()
  let calls = 0
  setFetchImpl(async () => (++calls === 1 ? old : next).response)
  const generate = () => getRecommendations({ action: 'refresh' })
  const cancelled = generate()
  abortRecommendations()
  const refresh = generate()
  old.resolve(recommendation('outdated'))
  assert.match((await cancelled).message, /取消/)
  const same = generate()
  next.resolve(recommendation('orchard'))
  const [one, two] = await Promise.all([refresh, same])
  assert.equal(calls, 2)
  assert.equal(one.items[0].word, 'orchard')
  assert.deepEqual(one.items, two.items)
  assert.deepEqual(getCandidates().map(item => item.word), ['orchard'])
})

test('分析在途时撤销密钥，不缓存旧分析、不以已删除密钥生成下一批', async () => {
  const [entryId] = addNormalizedVocab([{ word: 'orchard', original: 'orchard', context: '', explanation: '' }]).addedIds
  const analysis = deferred()
  let calls = 0
  setFetchImpl(async () => { calls++; return analysis.response })
  const refreshing = getRecommendations({ action: 'refresh' })
  updateSettings({ llm: { openai: { apiKey: '' } } })
  analysis.resolve(completion({ analyses: [{ entryId, lemma: 'orchard', level: 'B1', topic: 'general', specialist: false, confidence: 1 }] }))
  assert.match((await refreshing).message, /变化/)
  assert.equal(calls, 1)
  assert.equal(getAnalyses().size, 0)
  assert.equal(getRecommendationState().batchIds, null)
})

test('精筛重复 RPC 复用一批，暂停后立即重试，过期任务无法推进下一任务', async () => {
  const { id } = importCorpus(countCorpusWords('gravity'), 'ai').corpusProgress!
  const old = deferred()
  const next = deferred()
  let calls = 0
  setFetchImpl(async () => (++calls === 1 ? old : next).response)
  const cancelled = advanceCorpusReview(id, 0)
  pauseCorpusReview(id)
  const retry = advanceCorpusReview(id, 0)
  const duplicate = advanceCorpusReview(id, 0)
  old.resolve(completion({ decisions: [] }))
  await assert.rejects(cancelled, /暂停|取消/)
  next.resolve(keep('gravity'))
  const [one, two] = await Promise.all([retry, duplicate])
  assert.equal(calls, 2)
  assert.deepEqual(one.items, two.items)
  assert.deepEqual(one.corpusPreview.batch, ['gravity'])
  const newJob = importCorpus(countCorpusWords('timber'), 'ai').corpusProgress!
  await assert.rejects(advanceCorpusReview(id, 0), /已更换/)
  assert.equal(getRecommendationState().corpusJob?.id, newJob.id)
  assert.equal(calls, 2)
  discardCorpusReview(newJob.id)
})

test('最后一批已审校但入池失败，重开数据库仅提交本地检查点，不再调用模型', async () => {
  const job = importCorpus(countCorpusWords('gravity'), 'ai').corpusProgress!
  let calls = 0
  setFetchImpl(async () => { calls++; return keep('gravity') })
  getDb().run(`CREATE TRIGGER no_activation BEFORE INSERT ON recommendation_state
    WHEN json_type(NEW.payload, '$.corpusJob') IS NULL
    BEGIN SELECT RAISE(ABORT, 'synthetic activation error'); END`)
  try {
    await assert.rejects(advanceCorpusReview(job.id, 0), /activation error/)
    await initDatabase()
    assert.equal(getRecommendationState().corpusJob?.done, job.total)
    assert.deepEqual(getCandidates(), [])
  } finally { getDb().run('DROP TRIGGER IF EXISTS no_activation') }
  const completed = await advanceCorpusReview(job.id, job.total)
  assert.equal(calls, 1)
  assert.deepEqual(completed.corpusPreview.batch, ['gravity'])
  assert.equal(completed.corpusProgress, null)
})

test('在途复筛期间删除再导入相同拼写，新候选不继承旧任务的删除决定', async () => {
  saveCandidates([card('orchard')], Date.now(), {
    ...getRecommendationState(), coldLevel: 'B1', corpusPool: [{ word: 'gravity', count: 1 }]
  })
  const job = reviewCorpusWords(['gravity']).corpusProgress!
  const model = deferred()
  setFetchImpl(async () => model.response)
  const result = advanceCorpusReview(job.id, 0)
  removeCorpusWord('gravity')
  importCorpus(countCorpusWords('gravity gravity'))
  model.resolve(completion({ decisions: [{ id: 0, action: 'drop', reason: 'basic' }] }))
  assert.deepEqual((await result).corpusPreview.pending, ['gravity'])
  assert.equal(getRecommendationState().corpusPool[0].count, 2)
})

test('推荐按需查询代表样本并保持抽样顺序，样本外原拼写仍排除，备注和完整详情不进入画像', () => {
  const db = getDb()
  transaction(() => {
    for (let i = 0; i < 100; i++) {
      const word = 'item' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)
      const sources = JSON.stringify([{ original: word + 's', word, context: 'synthetic context' }])
      db.run(`INSERT INTO vocabulary(word,word_lower,count,created_at,updated_at,detail,note,sources)
        VALUES(?,?,?,?,?,'PRIVATE_DETAIL','PRIVATE_NOTE',?)`, [word, word, 1 + i % 7, i, i, sources])
    }
  })
  const all = listVocab()
  const expected = sampleVocabulary(all)
  const s = readProfile()
  assert.equal(s.totalWords, 100)
  assert.equal(s.sample.length, 60)
  assert.deepEqual(s.sample.map(e => e.id), expected.map(e => e.id))
  assert.doesNotMatch(JSON.stringify(getRecommendationIndex()), /PRIVATE|synthetic context/)
  assert.doesNotMatch(JSON.stringify(s.sample), /PRIVATE/)
  for (const entry of all) assert.ok(s.excluded.has(entry.word + 's'))
})

test('同次反馈的变形只影响一次领域偏好，排除当前批次不等于已收藏', () => {
  const now = 120 * DAY
  const profile = recommendationProfile([], [], DEFAULT_RECOMMENDATION_STATE, now)
  const candidates = [
    { ...card('gravity'), id: '1' },
    { ...card('orbit'), topic: 'science' as const, id: '2' }
  ]
  const skipped = ['brush', 'brushes', 'brushed', 'brushing'].map(word => ({
    word, feedbackWord: 'brush', kind: 'skip' as const, topic: 'general' as const,
    shownAt: now, updatedAt: now, lookedUpAt: 0
  }))
  assert.equal(chooseRecommendations(candidates, profile, skipped, now)[0].word, 'gravity')

  const ranked = (saved: boolean) => rankCorpus([
    { word: 'planet', count: 3, level: 'B2' },
    { word: 'timber', count: 1, level: 'B1' }
  ], {
    targetLevel: 'B1', hasEstimate: true, adjustment: 0, sample: [],
    excluded: new Set(['orbit']), collected: new Set(saved ? ['orbit'] : []),
    history: [{ word: 'orbit', kind: '', topic: 'science', shownAt: now - 10, updatedAt: 0, lookedUpAt: now }]
  }, now).map(item => item.word)
  assert.deepEqual(ranked(false), ['timber', 'planet'])
  assert.deepEqual(ranked(true), ['planet', 'timber'])
})

test('损坏的推荐记录不会被当成首次初始化，不发模型请求也不覆盖原值', async () => {
  let calls = 0
  setFetchImpl(async () => { calls++; return recommendation('timber') })
  for (const broken of ['null', '{"coldLevel":"B1"}', '{"batchIds":false}', '{"currentIds":[], "corpusJob":{}}', '{"bad":"PRIVATE"']) {
    getDb().run('INSERT OR REPLACE INTO recommendation_state (id,payload) VALUES(1,?)', [broken])
    await assert.rejects(getRecommendations(), /推荐队列数据异常/)
    assert.equal(rows('SELECT payload FROM recommendation_state')[0][0], broken)
  }
  assert.equal(calls, 0)
})
