import { strict as assert } from 'node:assert'
import { before, beforeEach, after, test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { getVocabById, listVocab } from '../src/main/db/vocabRepo'
import { getVocabViewEntry, queryVocabView } from '../src/main/services/vocabViewService'
import { reviewInventory, reviewableIds } from '../src/main/services/reviewEligibility'
import { createReviewService } from '../src/main/services/reviewService'
import { studySnapshot } from '../src/main/services/studyService'

const now = Date.UTC(2026, 6, 20, 12)

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'opencode', 'vocab-projection-'))
  await initDatabase()
})
beforeEach(() => {
  getDb().run('DELETE FROM review_events; DELETE FROM review_cards; DELETE FROM review_sessions; DELETE FROM vocabulary;')
})
after(() => flushDatabase())

test('千词摘要不携带详细资料或备注，单条读取及全量导出保留原文', t => {
  const db = getDb()
  const detail = 'long-detail-' + 'd'.repeat(8300)
  const context = 'secret-context-' + 'c'.repeat(7000)
  const source = JSON.stringify([{ original: 'history', word: 'history', explanation: 'synthetic', context }])
  const statement = db.prepare("INSERT INTO vocabulary (word,word_lower,brief,detail,note,status,sources,created_at,updated_at) VALUES(?,?,?,?,?,'ready',?,?,?)")
  try {
    for (let i = 0; i < 1000; i++) {
      statement.run(['sample' + i, 'sample' + i, 'short', detail, i ? '' : 'private-note', source, now, now])
    }
  } finally { statement.free() }

  const view = queryVocabView({}, now)
  const serialized = JSON.stringify(view)
  const fullSize = Buffer.byteLength(JSON.stringify(listVocab()))
  const size = Buffer.byteLength(serialized)
  t.diagnostic('JSON bytes, full records ' + fullSize + ', list projection ' + size)
  assert.equal(view.entries.length, 1000)
  assert.ok(fullSize > 14 * 1024 * 1024)
  assert.ok(size < fullSize / 20)
  assert.doesNotMatch(serialized, /secret-context|long-detail|private-note/)
  for (const entry of view.entries) {
    for (const key of ['detail', 'note', 'contextSentence', 'failReason', 'sources']) assert.equal(key in entry, false)
  }
  const preview = view.entries.find(entry => entry.hasNote)!
  assert.equal(preview.word, 'sample0')
  const full = getVocabViewEntry(preview.id, now).entry!
  assert.equal(full.detail, detail)
  assert.equal(full.sources![0].context, context)
  assert.equal(full.note, 'private-note')
  const { learning, ...original } = full
  assert.deepEqual(original, getVocabById(preview.id))
  assert.deepEqual(learning, preview.learning)
})

test('搜索使用完整简释、原词、详情和备注，超长预览按 Unicode 字符收敛', () => {
  const brief = '甲'.repeat(239) + '🦋' + 'tail-marker'
  const source = JSON.stringify([{ original: 'ages', word: 'age', context: 'not-a-match', explanation: '' }])
  const db = getDb()
  db.run("INSERT INTO vocabulary (word,word_lower,phonetic,pos,brief,detail,note,status,sources,created_at,updated_at) VALUES('age','age',?,?,?,?,?,'ready',?,?,?)",
    ['p'.repeat(499), 'n'.repeat(4096), brief, 'literal%_\\', 'only-note', source, now, now])
  const item = queryVocabView({}, now).entries[0]
  assert.equal(item.brief, '甲'.repeat(239) + '🦋…')
  assert.equal(item.phonetic, 'p'.repeat(96) + '…')
  assert.equal(item.pos, 'n'.repeat(64) + '…')
  assert.equal(getVocabViewEntry(item.id, now).entry!.brief, brief)
  for (const search of ['TAIL-marker', 'ages', 'literal%_\\', 'only-note', 'age', 'not-a-match', 'explanation', 'literalXQ\\']) {
    const expected = listVocab({ search }).map(entry => entry.id)
    assert.deepEqual(queryVocabView({ search }, now).entries.map(entry => entry.id), expected)
    assert.deepEqual(reviewInventory(search).map(entry => entry.id), expected)
  }
  assert.equal(queryVocabView({ search: 'TAIL-marker' }, now).matchedCount, 1)
  assert.equal(queryVocabView({ search: 'not-a-match' }, now).matchedCount, 0)
  assert.throws(() => queryVocabView([] as any, now))
  assert.throws(() => queryVocabView({ search: 'x'.repeat(10_001) }, now))
})

test('学习概览和实际出题按相同资格判断，空白前缀、同名旧词及搜索范围不丢失', () => {
  const db = getDb()
  const spaces = '\t \u2009\u3000\u00a0\ufeff\n'.repeat(120)
  const words = [
    ['same', 'legacy-key-1', 'ready', spaces + 'hidden answer', 'filter one'],
    ['same', 'legacy-key-2', 'ready', 'second', 'filter two'],
    ['empty', 'empty', 'ready', spaces, ''],
    [spaces, 'blank-word', 'ready', 'valid', ''],
    ['waiting', 'waiting', 'pending', 'stale', ''],
    ['error', 'error', 'failed', 'stale', '']
  ]
  for (const row of words) {
    db.run('INSERT INTO vocabulary (word,word_lower,status,brief,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', [...row, now, now])
  }
  const entries = listVocab()
  const ids = entries.filter(e => e.word === 'same').map(e => e.id)
  const inventory = reviewInventory()
  assert.deepEqual(inventory.map(row => row.id), entries.map(row => row.id), '保持抽题候选顺序')
  assert.deepEqual(inventory.filter(row => row.eligible).map(row => row.id), ids)
  assert.deepEqual(reviewableIds([...ids, ...inventory.map(e => e.id), -1]), new Set(ids))
  assert.deepEqual(reviewableIds([]), new Set())
  assert.equal(studySnapshot(now).eligible, 2)
  const review = createReviewService(() => now, () => 12)
  assert.deepEqual(review.overview(), { eligible: 2, fresh: 2, due: 0, unavailable: 4, active: null })
  assert.equal(review.overview('  filter one  ').eligible, 1)
  const session = review.start({ size: 10, mode: 'random', search: ' filter one ' })
  assert.equal(session.total, 1)
  assert.equal(session.question!.entryId, ids[1])
  assert.equal(session.answer, null)
  assert.doesNotMatch(JSON.stringify(session), /hidden answer/)
  const answer = review.reveal({ sessionId: session.id, questionId: session.question!.id, revision: session.revision })
  assert.equal(answer.answer!.brief, spaces + 'hidden answer')
  assert.equal(answer.answer!.note, 'filter one')
})

test('读取未变会话不重写整库，失效词条引起的推进只持久化一次', () => {
  const db = getDb()
  for (const word of ['first', 'second']) {
    db.run("INSERT INTO vocabulary (word,word_lower,brief,status,created_at,updated_at) VALUES(?,?,'meaning','ready',?,?)", [word, word, now, now])
  }
  const review = createReviewService(() => now, () => 35)
  const session = review.start({ mode: 'smart', size: 2 })
  flushDatabase(false, true)
  let writes = 0
  const original = db.export
  db.export = () => { writes++; return original.call(db) }
  try {
    assert.equal(review.get(session.id).revision, session.revision)
    assert.equal(review.overview().active?.id, session.id)
    flushDatabase(false, true)
    assert.equal(writes, 0)
    db.run("UPDATE vocabulary SET status='failed' WHERE id=?", [session.question!.entryId])
    const updated = review.get(session.id)
    assert.notEqual(updated.question?.entryId, session.question!.entryId)
    assert.equal(updated.revision, session.revision + 1)
    assert.equal(updated.summary.unavailable, 1)
    flushDatabase(false, true)
    assert.equal(writes, 1)
    assert.equal(review.get(session.id).revision, updated.revision)
    flushDatabase(false, true)
    assert.equal(writes, 1)
  } finally {
    db.export = original
  }
})
