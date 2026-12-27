import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { getRecommendationHistory } from '../src/main/db/recommendationRepo'
import {
  addNormalizedVocab,
  addVocab,
  deleteVocab,
  getVocabById,
  getVocabByWord,
  listVocab,
  pendingDetailIds,
  updateVocabDetail,
  updateVocabNote
} from '../src/main/db/vocabRepo'
import { LlmError, setFetchImpl } from '../src/main/llm/client'
import type { GeneratedDetail } from '../src/main/llm/wordDetail'
import { abortLookup, lookupWord, saveLookup } from '../src/main/services/lookupService'
import { createDetailQueue } from '../src/main/services/vocabService'
import { getSettings, updateSettings } from '../src/main/settings'
import { sameActiveLlm } from '../src/shared/llm'
import type { VocabSelection } from '../src/shared/types'

const generated: GeneratedDetail = { phonetic: '/t/', pos: 'n.', brief: '简释', detail: '合成详情' }
const source = (word: string, context = '', original = word) => ({ word, original, context, explanation: '测试说明' })
const pending = (word: string) => addNormalizedVocab([source(word)]).addedIds[0]
const noWait = async () => {}
const response = (data: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })
const normalization = () => response({ entries: [{ id: 0, original: 'went', word: 'go', explanation: '过去式' }] })
const sense = { pos: 'n.', meaning: '释义' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(fulfil => { resolve = fulfil })
  return { promise, resolve }
}

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-vocab-'))
  await initDatabase()
})
beforeEach(() => {
  getDb().run('DELETE FROM vocabulary; DELETE FROM recommendation_history;')
  updateSettings({ llm: { type: 'openai', openai: { apiKey: 'synthetic', model: 'mock', baseURL: 'https://mock.invalid/v1' } } })
  setFetchImpl(async () => { throw Error('用例未设置模拟服务') })
})
after(() => {
  flushDatabase(true)
  getDb().close()
})

test('按词头分组只计一次，保留各自语境与不同位置，重复摘录不改详情或备注', () => {
  const input = [
    { ...source('see', 'I saw it.', 'saw'), selection: { start: 2, end: 5 } },
    source('saw', 'A rusty saw.'),
    { ...source('SEE', 'We saw it.', 'saw'), selection: { start: 3, end: 6 } }
  ]
  const first = addNormalizedVocab([...input, input[0]], { ...generated, status: 'ready' })
  assert.deepEqual(first.added, ['see', 'saw'])
  const [verb, noun] = first.addedIds
  assert.equal(getVocabById(noun)!.contextSentence, 'A rusty saw.')
  assert.equal(getVocabById(verb)!.count, 1)
  assert.deepEqual(getVocabById(verb)!.sources, [input[0], input[2]])
  updateVocabNote(verb, '100%_\\')
  addNormalizedVocab(input, { status: 'failed', brief: '不应替换' })
  const entry = getVocabByWord('SEE')!
  assert.equal(entry.count, 2)
  assert.equal(entry.brief, generated.brief)
  assert.equal(entry.status, 'ready')
  assert.equal(entry.note, '100%_\\')
  assert.equal(entry.sources!.length, 2)
  for (const search of ['%', '_', '\\']) assert.deepEqual(listVocab({ search }).map(item => item.id), [verb])
  assert.throws(() => listVocab({ sortBy: 'constructor' as never }), /无效/)
  assert.throws(() => listVocab({ search: 'x'.repeat(10_001) }), /无效/)
})

test('批量摘录的末项写入失败，先前新增、来源与计数均回滚', async () => {
  addVocab(['old', 'OLD', ' '], 'Old.')
  const db = getDb()
  const initial = listVocab()
  db.run(`CREATE TEMP TRIGGER reject_last BEFORE INSERT ON vocabulary WHEN NEW.word='last'
    BEGIN SELECT RAISE(ABORT, 'reject last'); END`)
  try {
    assert.throws(() => addNormalizedVocab([source('old'), source('another'), source('last')]), /reject last/)
    assert.deepEqual(listVocab(), initial)
  } finally { db.run('DROP TRIGGER reject_last') }
  flushDatabase(false, true)
  await initDatabase()
  assert.deepEqual(listVocab(), initial)
})

test('启动仅扫描待处理 ID，未处理词不会受其他词详情或来源损坏影响，解析异常释放游标', async () => {
  const [invalid] = addNormalizedVocab([source('other')], { status: 'ready' }).addedIds
  const id = pending('orchard')
  getDb().run('UPDATE vocabulary SET sources=? WHERE id=?', ['{"note":"PRIVATE"', invalid])
  assert.deepEqual(pendingDetailIds(), [id])
  const calls: string[] = []
  const queue = createDetailQueue({ generate: async word => { calls.push(word); return generated }, wait: noWait })
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.deepEqual(calls, ['orchard'])
  assert.equal(getVocabById(id)?.status, 'ready')
  assert.throws(() => listVocab(), /来源数据异常/)
  assert.throws(() => getVocabById(invalid), /来源数据异常/)
  // 如果异常路径遗留活跃的 SQLite statement，此处结构修改无法完成。
  getDb().run('CREATE INDEX pipeline_probe ON vocabulary(note); DROP INDEX pipeline_probe;')
})

test('队列串行执行，处理中重复入队、批量恢复和重新生成不会重复调用模型，保留焦点位置', async () => {
  const [a] = addNormalizedVocab([{ ...source('see', 'I saw it.', 'saw'), selection: { start: 2, end: 5 } }]).addedIds
  const b = pending('next')
  const started = deferred<void>()
  const release = deferred<GeneratedDetail>()
  const calls: string[] = []
  let selection: VocabSelection | undefined
  const waits: number[] = []
  const queue = createDetailQueue({
    generate: async (word, _context, _settings, _signal, target) => {
      calls.push(word)
      if (word === 'see') {
        selection = target
        started.resolve()
        return release.promise
      }
      return generated
    },
    wait: async ms => { waits.push(ms) }
  })
  queue.enqueueDetail(a)
  queue.enqueueDetail(b)
  await started.promise
  queue.enqueueAllPending()
  queue.enqueueDetail(a)
  queue.regenerateDetail(a)
  assert.deepEqual(calls, ['see'])
  release.resolve(generated)
  await queue.whenIdle()
  assert.deepEqual(selection, { text: 'saw', start: 2, end: 5 })
  assert.deepEqual(calls, ['see', 'next'])
  assert.deepEqual(waits, [300, 300])
  assert.equal(getVocabById(b)?.brief, generated.brief)
})

test('平台保存或通知异常不把成功词条改为 failed，不阻塞下一词或重新计费', async () => {
  const first = pending('first')
  const second = pending('second')
  const messages: string[] = []
  let calls = 0
  let notifications = 0
  const queue = createDetailQueue({
    generate: async () => { calls++; return generated },
    wait: noWait,
    report: text => messages.push(text)
  })
  queue.setVocabChangedListener(() => {
    if (++notifications === 1) throw Error('synthetic storage failure')
    return Promise.reject(Error('synthetic notification failure'))
  })
  queue.enqueueDetail(first)
  queue.enqueueDetail(second)
  await queue.whenIdle()
  assert.equal(calls, 2)
  assert.equal(messages.length, 2)
  flushDatabase(false, true)
  await initDatabase()
  for (const id of [first, second]) {
    const entry = getVocabById(id)!
    assert.equal(entry.status, 'ready')
    assert.equal(entry.detail, generated.detail)
    assert.equal(entry.failReason, '')
  }
})

test('429 最多重试两次，保留已有字段，手动重试后清除失败信息', async () => {
  const [id] = addNormalizedVocab([source('retry')], { ...generated, status: 'ready' }).addedIds
  const waits: number[] = []
  let attempts = 0
  const queue = createDetailQueue({
    generate: async () => {
      if (++attempts <= 3) throw new LlmError('请求过于频繁（429）', 429)
      return { ...generated, brief: '新简释' }
    },
    wait: async ms => { waits.push(ms) }
  })
  queue.regenerateDetail(id)
  queue.regenerateDetail(id)
  await queue.whenIdle()
  assert.deepEqual(waits, [2000, 4000, 300])
  assert.equal(attempts, 3)
  const failed = getVocabById(id)!
  assert.equal(failed.status, 'failed')
  assert.match(failed.failReason, /429/)
  assert.equal(failed.detail, generated.detail)
  queue.regenerateDetail(id)
  await queue.whenIdle()
  const ready = getVocabById(id)!
  assert.equal(ready.brief, '新简释')
  assert.equal(ready.status, 'ready')
  assert.equal(ready.failReason, '')
  assert.equal(ready.count, 1)
})

test('退避期间删除词条或撤销密钥会阻止后续付费重试', async () => {
  for (const action of ['remove', 'revoke']) {
    const id = pending(action)
    let calls = 0
    const queue = createDetailQueue({
      generate: async () => { calls++; throw new LlmError('429', 429) },
      wait: async ms => {
        if (ms !== 2000) return
        if (action === 'remove') deleteVocab(id)
        else updateSettings({ llm: { openai: { apiKey: '' } } })
      }
    })
    queue.enqueueDetail(id)
    await queue.whenIdle()
    assert.equal(calls, 1)
    if (action === 'remove') assert.equal(getVocabById(id), null)
    else assert.match(getVocabById(id)!.failReason, /配置已变更/)
  }
})

test('删除中断详情请求并移除排队任务，迟到的模型响应不重建已删除词条', async () => {
  const first = pending('remove')
  const next = pending('queued')
  const started = deferred<AbortSignal>()
  const late = deferred<GeneratedDetail>()
  let calls = 0
  let notifications = 0
  const queue = createDetailQueue({
    generate: async (_word, _text, _settings, signal) => { calls++; started.resolve(signal!); return late.promise },
    wait: noWait
  })
  queue.setVocabChangedListener(() => { notifications++ })
  queue.enqueueDetail(first)
  queue.enqueueDetail(next)
  const signal = await started.promise
  for (const id of [first, next]) {
    deleteVocab(id)
    queue.cancelDetail(id)
  }
  assert.equal(signal.aborted, true)
  late.resolve(generated)
  await queue.whenIdle()
  assert.equal(calls, 1)
  assert.equal(notifications, 0)
  assert.deepEqual(listVocab(), [])
})

test('详情回写为条件更新，遇到 SQL 失败不覆盖后来的结果也不重复请求', async () => {
  const first = pending('defer')
  const second = pending('supersede')
  const last = pending('finish')
  const calls: string[] = []
  const messages: string[] = []
  const db = getDb()
  // sql.js 导出请求检查点会重开连接。持久触发器只拦截模型返回后的最终写入。
  db.run(`CREATE TRIGGER reject_write BEFORE UPDATE ON vocabulary WHEN NEW.word='defer' AND NEW.status='ready'
    BEGIN SELECT RAISE(ABORT, 'synthetic'); END`)
  try {
    const queue = createDetailQueue({
      generate: async word => {
        calls.push(word)
        if (word === 'supersede') updateVocabDetail(second, { status: 'ready', brief: '后续结果' })
        return generated
      },
      wait: noWait,
      report: text => messages.push(text)
    })
    for (const id of [first, second, last]) queue.enqueueDetail(id)
    await queue.whenIdle()
    assert.deepEqual(calls, ['defer', 'supersede', 'finish'])
    assert.equal(messages.length, 1)
    assert.equal(getVocabById(first)!.status, 'pending')
    assert.equal(getVocabById(second)!.brief, '后续结果')
    assert.equal(getVocabById(last)!.brief, generated.brief)
  } finally { db.run('DROP TRIGGER reject_write') }
})

test('查词结果使用可信缓存，重复收藏保留计数和备注，删除后可再次收藏', async () => {
  let calls = 0
  setFetchImpl(async () => ++calls === 1 ? normalization() : response(generated))
  const result = await lookupWord('trusted', 'went')
  assert.equal(result.word, 'go')
  assert.deepEqual(listVocab(), [])
  assert.deepEqual(getRecommendationHistory().map(entry => entry.word).sort(), ['go', 'went'])
  result.word = 'modified'
  result.brief = '不可信的外部副本'
  const [id] = saveLookup(result.id).addedIds
  updateVocabNote(id, '保留备注')
  assert.deepEqual(saveLookup(result.id).existed, ['go'])
  const stored = getVocabById(id)!
  assert.equal(stored.word, 'go')
  assert.equal(stored.note, '保留备注')
  assert.equal(stored.brief, generated.brief)
  assert.equal(stored.count, 1)
  assert.equal(stored.sources?.length, 1)
  deleteVocab(id)
  assert.deepEqual(saveLookup(result.id).added, ['go'])
  assert.equal(calls, 2)
})

test('中断与同 ID 新查询互不影响，归一后变更凭证不再发起详情请求', async () => {
  const old = deferred<Response>()
  const next = deferred<Response>()
  let calls = 0
  setFetchImpl(async () => (++calls === 1 ? old : next).promise)
  const first = lookupWord('same', 'went')
  abortLookup('same')
  const second = lookupWord('same', 'go', sense)
  old.resolve(normalization())
  await assert.rejects(first, /取消/)
  await assert.rejects(lookupWord('same', 'word'), /查询标识无效/)
  abortLookup('same')
  next.resolve(response(generated))
  await assert.rejects(second, /取消/)
  assert.equal(calls, 2)
  const changed = deferred<Response>()
  setFetchImpl(async () => { calls++; return changed.promise })
  const pendingLookup = lookupWord('changed', 'went')
  updateSettings({ llm: { openai: { apiKey: '' } } })
  changed.resolve(normalization())
  await assert.rejects(pendingLookup, /配置已变更/)
  assert.equal(calls, 3)
  assert.deepEqual(getRecommendationHistory(), [])
  assert.deepEqual(listVocab(), [])
})

test('只保留最近三十份成功查询，过期结果不能发起隐式请求或收藏', async () => {
  let calls = 0
  setFetchImpl(async () => { calls++; return response(generated) })
  const ids: string[] = []
  for (let i = 0; i < 31; i++) ids.push((await lookupWord('lookup-' + i, 'word', sense)).id)
  assert.throws(() => saveLookup(ids[0]), /已过期/)
  assert.deepEqual(saveLookup(ids[1]).added, ['word'])
  assert.deepEqual(saveLookup(ids[30]).existed, ['word'])
  assert.equal(calls, 31)
  assert.equal(getVocabByWord('word')!.count, 1)
})

test('后续请求只比较生效配置，修改另一协议的参数不会中断正在进行的操作', () => {
  const current = getSettings().llm
  const inactive = { ...current, anthropic: { ...current.anthropic, model: 'changed' } }
  assert.equal(sameActiveLlm(current, inactive), true)
  assert.equal(sameActiveLlm(current, { ...current, type: 'anthropic' }), false)
  for (const patch of [{ baseURL: 'https://another.invalid' }, { model: 'changed' }, { apiKey: '' }, { thinking: 'off' }] as const) {
    assert.equal(sameActiveLlm(current, { ...current, openai: { ...current.openai, ...patch } }), false)
  }
})
