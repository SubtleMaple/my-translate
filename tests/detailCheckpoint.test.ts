import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { dbPath, getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import {
  addVocab, getVocabById, pendingDetailIds, updateVocabDetail, updateVocabNote
} from '../src/main/db/vocabRepo'
import { LlmError } from '../src/main/llm/client'
import { createDetailQueue } from '../src/main/services/vocabService'
import { updateSettings } from '../src/main/settings'

const detail = { phonetic: '/t/', pos: 'n.', brief: '新简释', detail: '合成详情' }
const noWait = async () => {}
const key = 'synthetic-detail-checkpoint-key'
function gate() {
  let release!: () => void
  const wait = new Promise<void>(done => { release = done })
  return { wait, release }
}

// 仅在下方隔离配置的临时目录中制造文件替换失败。
function blockWrites() {
  const path = dbPath()
  renameSync(path, path + '.saved')
  mkdirSync(path)
  return () => {
    rmdirSync(path)
    renameSync(path + '.saved', path)
  }
}

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-detail-checkpoint-'))
  await initDatabase()
  updateSettings({ llm: { type: 'openai', openai: { apiKey: key, model: 'mock', baseURL: 'https://mock.invalid/v1' } } })
})
beforeEach(() => {
  getDb().run('DELETE FROM vocabulary')
  flushDatabase(true, true)
})
after(() => {
  flushDatabase(true, true)
  getDb().close()
})

test('详情请求发出前已有真实磁盘检查点，重启仅恢复未发送任务，手动重试不受旧回包影响', async () => {
  const [first, waiting] = addVocab(['first', 'waiting'], 'synthetic context').addedIds
  updateVocabNote(first, '保留备注')
  updateVocabDetail(first, { ...detail, status: 'ready', brief: '原有简释' })
  const started = gate()
  const late = gate()
  const oldCalls: string[] = []
  const old = createDetailQueue({
    generate: async word => {
      oldCalls.push(word)
      started.release()
      await late.wait
      return { ...detail, brief: '迟到回包' }
    },
    wait: noWait
  })
  old.regenerateDetail(first)
  old.enqueueDetail(waiting)
  await started.wait
  // 不主动 flush，直接重开 sql.js 读取请求发出时的文件。
  assert.equal(readFileSync(dbPath()).includes(key), false)
  await initDatabase()
  assert.equal(getVocabById(first)?.status, 'pending')
  assert.match(getVocabById(first)!.failReason, /请求已启动/)
  assert.equal(getVocabById(waiting)?.failReason, '')
  const retry = gate()
  const confirm = gate()
  const newCalls: string[] = []
  const restored = createDetailQueue({
    generate: async word => {
      newCalls.push(word)
      if (word === 'first') {
        retry.release()
        await confirm.wait
      }
      return detail
    },
    wait: noWait
  })
  restored.enqueueAllPending()
  restored.enqueueAllPending()
  await restored.whenIdle()
  assert.deepEqual(newCalls, ['waiting'])
  const paused = getVocabById(first)!
  assert.equal(paused.status, 'failed')
  assert.match(paused.failReason, /可能已计费.*手动重试/)
  assert.equal(paused.note, '保留备注')
  assert.equal(paused.brief, '原有简释')
  assert.equal(getVocabById(waiting)?.status, 'ready')
  restored.regenerateDetail(first)
  await retry.wait
  late.release()
  await old.whenIdle()
  assert.deepEqual(oldCalls, ['first'])
  assert.equal(getVocabById(first)?.status, 'pending')
  confirm.release()
  await restored.whenIdle()
  assert.deepEqual(newCalls, ['waiting', 'first'])
  assert.equal(getVocabById(first)?.brief, detail.brief)
  assert.equal(getVocabById(first)?.failReason, '')
})

test('已生成结果尚未保存就退出，存盘的请求标记防止重启自动重发', async () => {
  const [id] = addVocab(['finished'], '').addedIds
  let calls = 0
  const queue = createDetailQueue({ generate: async () => { calls++; return detail }, wait: noWait })
  queue.enqueueDetail(id)
  await queue.whenIdle()
  assert.equal(getVocabById(id)?.status, 'ready')
  await initDatabase()
  assert.equal(getVocabById(id)?.status, 'pending')
  queue.enqueueDetail(id)
  await queue.whenIdle()
  assert.equal(calls, 1)
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.equal(getVocabById(id)?.status, 'failed')
  assert.match(getVocabById(id)!.failReason, /可能已计费/)
  flushDatabase(false, true)
  await initDatabase()
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.equal(calls, 1)
  assert.deepEqual(pendingDetailIds(), [])
})

test('旧 pending 即使含历史说明也兼容恢复，单次生成和两次 429 重试共用一份持久检查点', async t => {
  const [id] = addVocab(['legacy'], '').addedIds
  getDb().run("UPDATE vocabulary SET fail_reason='旧版提示' WHERE id=?", [id])
  flushDatabase(false, true)
  await initDatabase()
  const exported = t.mock.method(getDb(), 'export')
  const writes: number[] = []
  const waits: number[] = []
  const queue = createDetailQueue({
    generate: async () => {
      writes.push(exported.mock.callCount())
      if (writes.length < 3) throw new LlmError('429', 429)
      return detail
    },
    wait: async ms => {
      waits.push(ms)
      if (ms >= 2000) queue.enqueueAllPending()
    }
  })
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.deepEqual(writes, [1, 1, 1])
  assert.deepEqual(waits, [2000, 4000, 300])
  assert.equal(getVocabById(id)?.status, 'ready')
  assert.equal(getVocabById(id)?.failReason, '')
})

test('退避中退出不重置重试次数重新收费，旧计时器不能继续操作新词库', async () => {
  const [id] = addVocab(['rate'], '').addedIds
  const backoff = gate()
  const release = gate()
  let calls = 0
  const queue = createDetailQueue({
    generate: async () => { calls++; throw new LlmError('429', 429) },
    wait: async ms => {
      if (ms !== 2000) return
      backoff.release()
      await release.wait
    }
  })
  queue.enqueueDetail(id)
  await backoff.wait
  await initDatabase()
  queue.enqueueAllPending()
  release.release()
  await queue.whenIdle()
  assert.equal(calls, 1)
  assert.match(getVocabById(id)!.failReason, /手动重试/)
})

test('请求前磁盘替换失败，整队停止且不反复导出，恢复后可手动重试', async t => {
  const ids = addVocab(['first', 'next', 'last'], 'synthetic').addedIds
  flushDatabase(false, true)
  const exported = t.mock.method(getDb(), 'export')
  const calls: string[] = []
  const reports: string[] = []
  let changes = 0
  const queue = createDetailQueue({
    generate: async word => { calls.push(word); return detail },
    wait: noWait,
    report: message => reports.push(message)
  })
  queue.setVocabChangedListener(() => { changes++ })
  const restore = blockWrites()
  try {
    queue.enqueueAllPending()
    await queue.whenIdle()
    assert.equal(exported.mock.callCount(), 1)
    assert.deepEqual(calls, [])
    assert.equal(changes, 1)
    assert.equal(reports.length, 1)
    assert.match(reports[0], /无法保存详情请求进度/)
    for (const id of ids) {
      assert.equal(getVocabById(id)?.status, 'failed')
      assert.match(getVocabById(id)!.failReason, /已暂停发送.*手动重试/)
    }
  } finally { restore() }
  flushDatabase(false, true)
  await initDatabase()
  queue.enqueueAllPending()
  await queue.whenIdle()
  assert.deepEqual(calls, [])
  queue.regenerateDetail(ids[1])
  await queue.whenIdle()
  assert.deepEqual(calls, ['next'])
  assert.equal(getVocabById(ids[1])?.status, 'ready')
})

test('单行请求标记 SQL 失败不发送该词，也不妨碍其余词正常保存并生成', async () => {
  const [broken, next] = addVocab(['broken', 'other'], '').addedIds
  const calls: string[] = []
  const reports: string[] = []
  getDb().run(`CREATE TEMP TRIGGER reject_marker BEFORE UPDATE ON vocabulary
    WHEN NEW.word='broken' AND NEW.status='pending' AND NEW.fail_reason<>''
    BEGIN SELECT RAISE(ABORT, 'private synthetic failure'); END`)
  const queue = createDetailQueue({
    generate: async word => { calls.push(word); return detail },
    wait: noWait,
    report: message => reports.push(message)
  })
  queue.enqueueDetail(broken)
  queue.enqueueDetail(next)
  await queue.whenIdle()
  assert.deepEqual(calls, ['other'])
  assert.equal(getVocabById(broken)?.status, 'failed')
  assert.equal(getVocabById(next)?.status, 'ready')
  assert.equal(reports.length, 1)
  assert.doesNotMatch(reports[0], /private/)
})
