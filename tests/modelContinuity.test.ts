import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import frequencies from 'norvig-frequencies'

import * as mobile from '../src/android/database'
import { dictionary } from '../src/main/application/dictionary'
import type { HostPorts } from '../src/main/application/ports'
import { preferences } from '../src/main/application/preferences'
import { reading } from '../src/main/application/reading'
import { dbPath, getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { getRecommendationState, saveRecommendationState } from '../src/main/db/recommendationRepo'
import {
  addVocab, completePendingDetail, deleteVocab, getVocabById, pendingDetailIds, updateVocabNote
} from '../src/main/db/vocabRepo'
import { setFetchImpl } from '../src/main/llm/client'
import { lookupWord } from '../src/main/services/lookupService'
import {
  advanceCorpusReview, getRecommendations, importCorpus
} from '../src/main/services/recommendationService'
import { createDetailQueue } from '../src/main/services/vocabService'
import { getSettings, updateSettings } from '../src/main/settings'
import { countCorpusWords } from '../src/shared/corpus'

const first = { apiKey: 'synthetic-first-key', model: 'mock', baseURL: 'https://first.invalid/v1' }
const second = { apiKey: 'synthetic-second-key', model: 'mock', baseURL: 'https://second.invalid/v1' }
const detail = { phonetic: '/t/', pos: 'n.', brief: '合成简释', detail: '合成详情' }
const completion = (value: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
const normalization = () => completion({ entries: [{ id: 0, original: 'went', word: 'go', explanation: '过去式' }] })
const host: HostPorts = { emit: () => {}, exportVocab: async () => ({ status: 'empty' }) }
const settings = preferences(host)
const reader = reading(host)
const commands = dictionary()
const current = () => getRecommendations({ allowGenerate: false })
const change = () => settings.setSettings({ llm: { openai: second } })
const noWait = async () => {}

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-continuity-'))
  await initDatabase()
})

beforeEach(() => {
  getDb().run(`
    DELETE FROM vocabulary;
    DELETE FROM recommendation_candidates;
    DELETE FROM recommendation_state;
    DELETE FROM recommendation_history;
    DELETE FROM recommendation_analysis;
  `)
  flushDatabase(true, true)
  updateSettings({ llm: { type: 'openai', openai: { ...first, thinking: 'auto' } } })
  setFetchImpl(async () => { throw Error('不应发起模型请求') })
})

after(() => {
  flushDatabase(true, true)
  getDb().close()
})

test('归一等待中切换服务，保留已付费的词头与位置，新增词不会在重启后将原文发往新服务', async () => {
  const normalizing = gate()
  const requests: string[] = []
  setFetchImpl(async url => {
    requests.push(String(url))
    await normalizing.wait
    return normalization()
  })
  const adding = reader.addVocab([{ text: 'went', start: 2, end: 6 }], 'I went home.')
  await settings.setSettings({ llm: { type: 'anthropic', anthropic: second } })
  normalizing.release()
  const result = await adding
  assert.deepEqual(result.added, ['go'])
  assert.equal(result.detailPaused, true)
  flushDatabase(false, true)
  await initDatabase()
  const [id] = result.addedIds
  const word = getVocabById(id)!
  assert.equal(word.status, 'failed')
  assert.match(word.failReason, /手动重新生成/)
  assert.deepEqual(word.sources?.[0].selection, { start: 2, end: 6 })
  const queue = createDetailQueue({
    generate: async (_word, _context, llm) => {
      requests.push(llm.type)
      return detail
    },
    wait: noWait
  })
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.equal(requests.length, 1)
  assert.match(requests[0], /^https:\/\/first\.invalid\//)
  queue.regenerateDetail(id)
  await queue.whenIdle()
  assert.equal(requests[1], 'anthropic')
  assert.equal(getVocabById(id)?.status, 'ready')
})

test('多词等待期间换密钥，队列不会用当前设置为旧任务继续联网', async () => {
  const [firstId, nextId] = addVocab(['first', 'next'], 'synthetic').addedIds
  const words: string[] = []
  const queue = createDetailQueue({
    generate: async word => {
      words.push(word)
      updateSettings({ llm: { openai: { apiKey: second.apiKey } } })
      return detail
    },
    wait: noWait
  })
  queue.enqueueDetail(firstId)
  queue.enqueueDetail(nextId)
  await queue.whenIdle()
  assert.deepEqual(words, ['first'])
  assert.equal(getVocabById(firstId)?.status, 'ready')
  assert.match(getVocabById(nextId)!.failReason, /配置已变更/)
})

test('真实摘词与设置命令共用队列，切换服务取消在途请求并清空后续任务', async () => {
  const started = gate()
  const late = gate()
  const requests: string[] = []
  let interrupted = false
  setFetchImpl(async (url, init) => {
    requests.push(String(url))
    if (requests.length === 1) return completion({ entries: [
      { id: 0, original: 'went', word: 'go', explanation: '过去式' },
      { id: 1, original: 'home', word: 'home', explanation: '原形' }
    ] })
    init?.signal?.addEventListener('abort', () => { interrupted = true })
    started.release()
    await late.wait
    return completion(detail)
  })
  const result = await reader.addVocab([
    { text: 'went', start: 2, end: 6 }, { text: 'home', start: 7, end: 11 }
  ], 'I went home.')
  await started.wait
  await change()
  assert.equal(interrupted, true)
  late.release()
  await new Promise(resolve => setImmediate(resolve))
  await initDatabase()
  assert.equal(requests.length, 2)
  for (const url of requests) assert.match(url, /^https:\/\/first\.invalid\//)
  assert.deepEqual(pendingDetailIds(), [])
  for (const id of result.addedIds) assert.match(getVocabById(id)!.failReason, /手动重新生成/)
})

test('切换时中断在途详情，立即手动重试仍能入队，迟到响应和删除不会复活旧任务', async () => {
  const [id, removed] = addVocab(['retry', 'remove'], 'synthetic').addedIds
  const called = gate()
  const late = gate()
  const urls: string[] = []
  let aborted = false
  const queue = createDetailQueue({
    generate: async (_word, _context, llm, signal) => {
      urls.push(llm.openai.baseURL)
      if (urls.length > 1) return detail
      signal?.addEventListener('abort', () => { aborted = true })
      called.release()
      await late.wait
      return { ...detail, brief: '过期结果' }
    },
    wait: noWait
  })
  queue.enqueueDetail(id)
  queue.enqueueDetail(removed)
  await called.wait
  queue.pauseForModelChange()
  assert.equal(aborted, true)
  await change()
  deleteVocab(removed)
  queue.cancelDetail(removed)
  queue.regenerateDetail(id)
  queue.regenerateDetail(id)
  late.release()
  await queue.whenIdle()
  assert.deepEqual(urls, [first.baseURL, second.baseURL])
  assert.equal(getVocabById(id)?.brief, detail.brief)
  assert.equal(getVocabById(removed), null)
})

test('非生效配置和同值保存不影响任务，换密钥会暂停全部 pending，保留已完成的词条和备注', async () => {
  const [a, b, c] = addVocab(['first', 'second', 'ready'], 'synthetic').addedIds
  completePendingDetail(c, { ...detail, status: 'ready' })
  updateVocabNote(a, '保存笔记')
  const start = (await current()).modelRevision
  assert.ok(start)
  await settings.setSettings({ ui: { theme: 'dark' }, llm: { anthropic: second, openai: first } })
  assert.equal((await current()).modelRevision, start)
  assert.equal(pendingDetailIds().length, 2)
  await settings.setSettings({ llm: { openai: { apiKey: second.apiKey } } })
  const next = (await current()).modelRevision
  assert.ok(next && next !== start)
  await initDatabase()
  assert.deepEqual(pendingDetailIds(), [])
  for (const id of [a, b]) assert.match(getVocabById(id)!.failReason, /手动重新生成/)
  assert.equal(getVocabById(a)?.note, '保存笔记')
  assert.equal(getVocabById(c)?.status, 'ready')
  const bytes = readFileSync(dbPath())
  for (const secret of [start, next, first.apiKey, second.apiKey]) assert.equal(bytes.includes(secret), false)
})

test('待生成状态刚完成或被删除，切换模型先落盘，直接重开词库也不会按旧快照恢复', async () => {
  const [done, removed] = addVocab(['done', 'removed'], 'synthetic').addedIds
  flushDatabase(false, true)
  completePendingDetail(done, { ...detail, status: 'ready' })
  deleteVocab(removed)
  await change()
  await initDatabase()
  assert.deepEqual(pendingDetailIds(), [])
  assert.equal(getVocabById(done)?.status, 'ready')
  assert.equal(getVocabById(removed), null)
})

test('词库写入失败不得跳过待生成状态保存，重试仍受保护；没有待生成变化时允许独立保存配置', async () => {
  const path = dbPath()
  function block() {
    renameSync(path, path + '.saved')
    mkdirSync(path)
  }
  function restore() {
    rmdirSync(path)
    renameSync(path + '.saved', path)
  }
  const [id] = addVocab(['pending'], 'synthetic').addedIds
  flushDatabase(false, true)
  block()
  try {
    assert.throws(change, /尚未保存/)
    assert.deepEqual(pendingDetailIds(), [])
    assert.throws(change, /尚未保存/)
    assert.equal(getSettings().llm.openai.baseURL, first.baseURL)
  } finally { restore() }
  await change()
  await initDatabase()
  assert.equal(getVocabById(id)?.status, 'failed')
  updateVocabNote(id, '仅修改备注')
  block()
  try {
    await settings.setSettings({ llm: { openai: first } })
    assert.equal(getSettings().llm.openai.baseURL, first.baseURL)
  } finally { restore() }
})

test('模型切换再切回，旧查词不能继续自动请求详情，旧精筛版本也不能复用', async () => {
  const start = importCorpus(countCorpusWords('gravity'), 'ai')
  const task = start.corpusProgress!
  const gateA = gate()
  let calls = 0
  setFetchImpl(async () => {
    calls++
    await gateA.wait
    return normalization()
  })
  const lookup = lookupWord('lookup', 'went')
  await change()
  await settings.setSettings({ llm: { openai: first } })
  gateA.release()
  await assert.rejects(lookup, /配置已变更/)
  assert.notEqual((await current()).modelRevision, start.modelRevision)
  await assert.rejects(advanceCorpusReview(task.id, 0), /精筛已暂停/)
  await assert.rejects(async () => commands.advanceCorpusReview(task.id, 0), /精筛已暂停/)
  await assert.rejects(advanceCorpusReview(task.id, 0, start.modelRevision), /精筛已暂停/)
  assert.equal(calls, 1)
  assert.equal(getRecommendationState().corpusJob?.done, 0)
})

test('推荐先读缓存再生成，在两次请求之间换模型不会自动发送词库，离线补位仍可用', async () => {
  saveRecommendationState({ ...getRecommendationState(), coldLevel: 'B1' })
  const { modelRevision } = await current()
  await change()
  let calls = 0
  setFetchImpl(async () => { calls++; return completion({}) })
  await assert.rejects(getRecommendations({ modelRevision: null as never }), /推荐请求无效/)
  for (const action of ['current', 'refresh'] as const) {
    const page = await getRecommendations({ action, modelRevision })
    assert.match(page.message, /配置已变更/)
    assert.notEqual(page.modelRevision, modelRevision)
    assert.equal(getRecommendationState().lastAttempt, 0)
  }
  saveRecommendationState({ ...getRecommendationState(), corpusPool: [{ word: 'gravity', count: 2 }] })
  const local = await getRecommendations({ action: 'refresh', modelRevision })
  assert.equal(local.items[0].word, 'gravity')
  assert.equal(calls, 0)
})

test('Android 切换前只要求持久化已退出待生成队列的更改，写入失败保留标记到恢复为止', async () => {
  let fail = false
  let stored: string | null = null
  let attempts = 0
  globalThis.AndroidHost = {
    read: () => JSON.stringify({ value: stored }),
    write: (_name, value) => {
      attempts++
      if (fail) return JSON.stringify({ error: '合成写入失败' })
      stored = value
      return '{}'
    },
    sha256: () => '', post: () => {}, request: () => {}, cancel: () => {}, exportFile: () => {}
  }
  const wasm = readFileSync('node_modules/sql.js/dist/sql-wasm.wasm')
  await mobile.initDatabase(wasm)
  const db = mobile.getDb()
  db.run("INSERT INTO vocabulary(word,word_lower,created_at,updated_at) VALUES('old','old',1,1)")
  mobile.markDirty()
  mobile.flushDatabase()
  const writes = attempts
  try {
    fail = true
    db.run("UPDATE vocabulary SET note='备注'")
    mobile.markDirty()
    mobile.flushPendingRemovals()
    assert.equal(attempts, writes)
    db.run("UPDATE vocabulary SET status='failed'")
    mobile.markDirty()
    mobile.notePendingRemoval()
    assert.throws(() => mobile.flushPendingRemovals(), /写入失败/)
    assert.throws(() => mobile.flushPendingRemovals(), /写入失败/)
    fail = false
    mobile.flushPendingRemovals()
    assert.equal(attempts, writes + 3)
    mobile.markDirty()
    mobile.flushPendingRemovals()
    assert.equal(attempts, writes + 3)
    await mobile.initDatabase(wasm)
    assert.equal(mobile.getDb().exec('SELECT status FROM vocabulary')[0].values[0][0], 'failed')
  } finally {
    fail = false
    mobile.flushDatabase()
    mobile.getDb().close()
  }
})

test('精筛在途换模型，先保存有效回包，拒绝旧版本续批，恢复后显式继续只发剩余词', async () => {
  const start = importCorpus(countCorpusWords(frequencies.slice(5100, 5180).join(' ').toLowerCase()), 'ai')
  const { id, total } = start.corpusProgress!
  assert.ok(total > 40 && total <= 80)
  const sent: [string, number][] = []
  const firstBatch = gate()
  setFetchImpl(async (url, init) => {
    const body = JSON.parse(String(init?.body))
    const { candidates } = JSON.parse(body.messages[1].content)
    sent.push([new URL(String(url)).origin, candidates[0].id])
    await firstBatch.wait
    return completion({ decisions: candidates.map((item: { id: number; word: string }) => ({
      id: item.id, lemma: item.word, level: 'B1', reason: 'useful', action: 'keep'
    })) })
  })
  const reviewing = commands.advanceCorpusReview(id, 0, start.modelRevision)
  await change()
  firstBatch.release()
  const checkpoint = await reviewing
  assert.equal(checkpoint.corpusProgress?.done, 40)
  assert.notEqual(checkpoint.modelRevision, start.modelRevision)
  await assert.rejects(advanceCorpusReview(id, 40, start.modelRevision), /点击继续/)
  await initDatabase()
  const resumed = await current()
  assert.equal(resumed.corpusProgress?.done, 40)
  assert.deepEqual(sent, [['https://first.invalid', 0]])
  const persisted = readFileSync(dbPath())
  for (const secret of [first.apiKey, second.apiKey, start.modelRevision!, resumed.modelRevision!]) {
    assert.equal(persisted.includes(secret), false)
  }
  const done = await commands.advanceCorpusReview(id, 40, resumed.modelRevision)
  assert.equal(done.corpusProgress, null)
  assert.deepEqual(sent, [['https://first.invalid', 0], ['https://second.invalid', 40]])
})
