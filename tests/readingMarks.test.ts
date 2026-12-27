import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { dbPath, getDb, initDatabase } from '../src/main/db/database'
import { insertImportedEntries } from '../src/main/db/importRepo'
import { flushDatabase } from '../src/main/db/persist'
import { ReadingIndex } from '../src/main/db/readingIndex'
import { invalidateReadingIndex } from '../src/main/db/readingRepo'
import { transaction } from '../src/main/db/sql'
import {
  addNormalizedVocab, addVocab, completePendingDetail, deleteVocab, getVocabById,
  saveLookupEntry, updateVocabNote
} from '../src/main/db/vocabRepo'
import { getReadingMarks, hasVocabWord } from '../src/main/services/readingService'
import { MAX_READING_LENGTH, type VocabEntry, type VocabSelection, type WordSource } from '../src/shared/types'

const mark = (text: string, start: number, end = start + text.length) => ({ text, start, end })
const source = (word: string, context: string, target: VocabSelection): WordSource => ({
  word, context, original: target.text, explanation: '', selection: { start: target.start, end: target.end }
})
const entry = (word: string, context: string): VocabEntry => ({
  id: 99, word, brief: '', note: '', contextSentence: context, phonetic: '', pos: '', detail: '',
  createdAt: 1, updatedAt: 1, count: 1, status: 'ready', failReason: '',
  sources: [source(word, context, mark(word, context.indexOf(word)))]
})

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-marks-'))
  await initDatabase()
})
beforeEach(() => {
  getDb().run('DELETE FROM vocabulary')
  invalidateReadingIndex()
})
after(() => {
  flushDatabase(true, true)
  getDb().close()
})

test('仓储不从无位置历史来源、旧例句或词头推断已收录位置，重复词只标有证据的那一处', () => {
  const context = 'I saw a rusty saw.'
  addVocab(['saw'], context)
  const [id] = addNormalizedVocab([{ word: 'see', original: 'saw', context, explanation: '过去式' }]).addedIds
  assert.equal(hasVocabWord('saw'), true)
  assert.equal(hasVocabWord('see'), true)
  assert.deepEqual(getReadingMarks(context), [])
  const first = mark('saw', 2)
  addNormalizedVocab([source('see', context, first)])
  assert.deepEqual(getReadingMarks(context), [first])
  assert.equal(getVocabById(id)?.sources?.length, 2)
  assert.deepEqual(getReadingMarks(context.toUpperCase()), [])
  deleteVocab(id)
  assert.deepEqual(getReadingMarks(context), [])
})

test('按完整 UTF-16 原文和词边界验证短语、重复位置、错位与非法范围，按起止位置排序', () => {
  const context = '😀 I saw a saw.\r\nWe went,  home.'
  const first = mark('saw', context.indexOf('saw'))
  const last = mark('saw', context.lastIndexOf('saw'))
  const phrase = mark('went home', context.indexOf('went'), context.length - 1)
  const also = mark('went', phrase.start)
  addNormalizedVocab([
    source('go home', context, phrase), source('saw', context, last),
    source('see', context, first), source('other', context, first), source('go', context, also),
    source('incorrect', context, mark('SAW', last.start)),
    source('partial', context, mark('ome', context.indexOf('home') + 1)),
    source('boundary', context, mark('a', -1)),
    source('wrong', context, mark('i', context.indexOf('I'))),
    source('fraction', context, mark('a', context.indexOf(' a ') + 1.5)),
    source('boolean', 'a saw', mark('a', false as never, 1))
  ])
  assert.deepEqual(getReadingMarks(context), [first, last, also, phrase])
  assert.deepEqual(getReadingMarks('a saw'), [])
  for (const changed of [' ' + context, context.replace('\r\n', '\n'), context.replace('😀', '🦋'), context + '\0']) {
    assert.deepEqual(getReadingMarks(changed), [])
  }
  assert.deepEqual(getReadingMarks('  \n'), [])
  assert.throws(() => getReadingMarks('x'.repeat(MAX_READING_LENGTH + 1)), /分段/)
})

test('相同长度和采样片段只缩小查询范围，签名碰撞仍逐字验证全文', () => {
  const a = 'target ' + 'x'.repeat(200)
  const b = a.slice(0, 25) + 'y' + a.slice(26)
  const probe = new ReadingIndex()
  probe.add(1, a)
  assert.deepEqual(probe.candidates(b).ids, [1])
  const target = mark('target', 0)
  addNormalizedVocab([source('target', a, target)])
  assert.deepEqual(getReadingMarks(b), [])
  assert.deepEqual(getReadingMarks(a), [target])
  assert.deepEqual(getReadingMarks(b), [])
  addNormalizedVocab([source('target', b, target)])
  assert.deepEqual(getReadingMarks(b), [target])
})

test('首次查询逐行建索引，后续未命中不读来源，增量摘词、改备注、详情回写和删除不重扫', t => {
  const db = getDb()
  const prepare = t.mock.method(db, 'prepare')
  const scans = () => prepare.mock.calls.filter(({ arguments: [sql] }) =>
    /^SELECT id, sources FROM vocabulary ORDER BY id$/i.test(String(sql))).length
  const context = 'word word'
  const first = mark('word', 0)
  const second = mark('word', 5)
  assert.deepEqual(getReadingMarks(context), [])
  assert.equal(scans(), 1)
  const reads = prepare.mock.callCount()
  for (let i = 0; i < 100; i++) assert.deepEqual(getReadingMarks('typing ' + i), [])
  assert.equal(prepare.mock.callCount(), reads)
  const [id] = addNormalizedVocab([source('word', context, first)]).addedIds
  assert.deepEqual(getReadingMarks(context), [first])
  addNormalizedVocab([source('word', context, second)])
  updateVocabNote(id, '保留')
  completePendingDetail(id, { status: 'ready', brief: '含义' })
  assert.deepEqual(getReadingMarks(context), [first, second])
  deleteVocab(id)
  assert.deepEqual(getReadingMarks(context), [])
  saveLookupEntry(source('word', context, second), { status: 'ready' })
  assert.deepEqual(getReadingMarks(context), [second])
  assert.equal(scans(), 1)
  assert.ok(prepare.mock.calls.every(call => !String(call.arguments[0]).includes('json_each')))
})

test('同文千处摘录分批读取并复用结果，重复刷新不触发查询，删除和新增精确更新', t => {
  const db = getDb()
  const context = 'word '.repeat(1001)
  const insert = db.prepare(`
    INSERT INTO vocabulary(word, word_lower, sources, created_at, updated_at) VALUES (?, ?, ?, 1, 1)
  `)
  try {
    transaction(() => {
      for (let i = 0; i < 1000; i++) {
        const word = 'synthetic-' + i
        insert.run([word, word, JSON.stringify([source(word, context, mark('word', i * 5))])])
      }
    })
  } finally { insert.free() }
  const firstId = Number(db.exec('SELECT min(id) FROM vocabulary')[0].values[0][0])
  getReadingMarks('different input')
  const prepare = t.mock.method(db, 'prepare')
  const marks = getReadingMarks(context)
  assert.equal(marks.length, 1000)
  assert.equal(prepare.mock.callCount(), 2)
  marks[0].text = 'caller changed'
  assert.deepEqual(getReadingMarks(context)[0], mark('word', 0))
  assert.equal(prepare.mock.callCount(), 2)
  deleteVocab(firstId)
  assert.deepEqual(getReadingMarks(context)[0], mark('word', 5))
  addNormalizedVocab([source('new', context, mark('word', 5000))])
  assert.deepEqual(getReadingMarks(context).at(-1), mark('word', 5000))
})

test('导入按提交结果更新，重复冲突回滚、事务内试读和失败删除不会污染快照', () => {
  const context = 'before after'
  assert.deepEqual(getReadingMarks(context), [])
  insertImportedEntries([entry('before', context)])
  const first = mark('before', 0)
  const second = mark('after', 7)
  assert.deepEqual(getReadingMarks(context), [first])
  assert.throws(() => insertImportedEntries([entry('after', context), entry('before', context)]), /UNIQUE/)
  assert.deepEqual(getReadingMarks(context), [first])
  const id = Number(getDb().exec('SELECT id FROM vocabulary')[0].values[0][0])
  assert.throws(() => transaction(() => {
    addNormalizedVocab([source('after', context, second)])
    assert.deepEqual(getReadingMarks(context), [first, second])
    deleteVocab(id)
    assert.deepEqual(getReadingMarks(context), [second])
    throw Error('rollback')
  }), /rollback/)
  assert.deepEqual(getReadingMarks(context), [first])
  getDb().run("CREATE TEMP TRIGGER reject_delete BEFORE DELETE ON vocabulary BEGIN SELECT RAISE(ABORT, 'keep'); END")
  try {
    assert.throws(() => deleteVocab(id), /keep/)
    assert.deepEqual(getReadingMarks(context), [first])
  } finally { getDb().run('DROP TRIGGER reject_delete') }
  insertImportedEntries([entry('after', context)])
  assert.deepEqual(getReadingMarks(context), [first, second])
})

test('损坏的来源不会发布部分索引或泄漏原文，修复后首次重查成功', () => {
  const context = 'target'
  const target = mark('target', 0)
  addNormalizedVocab([source('target', context, target)])
  const [invalid] = addVocab(['damaged'], context).addedIds
  getDb().run('UPDATE vocabulary SET sources=? WHERE id=?', ['{"private-text":', invalid])
  assert.throws(() => getReadingMarks(context), /^Error: 词条来源数据异常，原记录已保留$/)
  getDb().run("UPDATE vocabulary SET sources='[]' WHERE id=?", [invalid])
  assert.deepEqual(getReadingMarks(context), [target])
})

test('磁盘写入失败仍按已提交的内存库查询，重开数据库后隔离旧句柄与原文快照', async () => {
  const context = 'target'
  const markA = mark('target', 0)
  const path = dbPath()
  flushDatabase(true, true)
  assert.deepEqual(getReadingMarks(context), [])
  renameSync(path, path + '.saved')
  mkdirSync(path)
  try {
    addNormalizedVocab([source('target', context, markA)])
    assert.throws(() => flushDatabase(false, true), /尚未保存/)
    assert.deepEqual(getReadingMarks(context), [markA])
  } finally {
    rmdirSync(path)
    renameSync(path + '.saved', path)
  }
  flushDatabase(false, true)
  await initDatabase()
  assert.deepEqual(getReadingMarks(context), [markA])
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-other-marks-'))
  await initDatabase()
  assert.deepEqual(getReadingMarks(context), [])
  assert.equal(getDb().exec('PRAGMA user_version')[0].values[0][0], 5)
})

test('单词积累的不同原文超过内存上限时，仍能命中同一词条早期和末尾的来源', t => {
  const target = mark('word', 0)
  const values = Array.from({ length: 33_000 }, (_, i) => source('word', 'word ' + i, target))
  getDb().run(`INSERT INTO vocabulary(word, word_lower, sources, created_at, updated_at)
    VALUES ('word', 'word', ?, 1, 1)`, [JSON.stringify(values)])
  assert.deepEqual(getReadingMarks('word x'), [])
  const prepare = t.mock.method(getDb(), 'prepare')
  assert.deepEqual(getReadingMarks('word 0'), [target])
  assert.deepEqual(getReadingMarks('word 32999'), [target])
  assert.ok(prepare.mock.calls.some(call => String(call.arguments[0]).includes('BETWEEN')))
})
