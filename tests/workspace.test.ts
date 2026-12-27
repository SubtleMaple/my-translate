import { strict as assert } from 'node:assert'
import { after, before, beforeEach, test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initDatabase, getDb } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { addNormalizedVocab, deleteVocab, listVocab } from '../src/main/db/vocabRepo'
import { reviewTransaction, saveReviewEvent, saveReviewMemory } from '../src/main/db/reviewRepo'
import { scheduleReview } from '../src/main/services/reviewScheduler'
import { studyPage, studySnapshot } from '../src/main/services/studyService'
import { getReadingMarks, hasVocabWord } from '../src/main/services/readingService'
import { createVocabImporter } from '../src/main/services/vocabImportService'
import { createVocabExport, serializeVocabExport } from '../src/shared/vocabExport'
import { parseVocabExport } from '../src/shared/vocabImport'
import { splitVocabExport } from '../src/shared/vocabParts'
import { IMPORT_CHUNK_CHARS, type ImportReceipt, type VocabEntry } from '../src/shared/types'
import { COMMANDS, IPC } from '../src/shared/ipc'
import { commandHandlers } from '../src/main/application/commands'
import { WORDS_PER_PAGE, readingPages } from '../src/renderer/src/lib/readingPages'

const now = new Date(2026, 2, 9, 15, 30).getTime()
const start = (i: number) => new Date(2026, 2, 9 + i).getTime()
const importer = createVocabImporter()
const context = '🌱 I saw a rusty saw.'
function sample(word: string, id = 1): VocabEntry {
  return {
    id, word, phonetic: '/test/', pos: 'n.', brief: '示例', detail: '## 详细释义', note: '用户备注',
    contextSentence: context, count: 3, status: 'ready', failReason: '', createdAt: start(-1), updatedAt: now,
    sources: [{ original: 'saw', word, explanation: '原词', context, selection: { start: 5, end: 8 } }]
  }
}
function ready(word: string) {
  return addNormalizedVocab([{ original: word, word, context: '', explanation: '' }],
    { status: 'ready', brief: '测试解释' }).addedIds[0]
}
function encode(entries: VocabEntry[]) {
  return serializeVocabExport(entries, 'json', '0.3.0', new Date(now))
}
function stage(text: string): ImportReceipt {
  let receipt: ImportReceipt | undefined
  for (let offset = 0; offset < text.length; offset += IMPORT_CHUNK_CHARS) {
    receipt = importer.stage({ token: receipt?.token, text: text.slice(offset, offset + IMPORT_CHUNK_CHARS), offset,
      final: offset + IMPORT_CHUNK_CHARS >= text.length })
  }
  return receipt!
}
before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'reading-app-'))
  await initDatabase()
})
beforeEach(() => {
  getDb().run('DELETE FROM review_events; DELETE FROM review_cards; DELETE FROM review_sessions; DELETE FROM vocabulary;')
})
after(() => flushDatabase(true))

test('应用命令白名单唯一且完整，不提供任意事件、时间或窗口坐标给 UI', async () => {
  const handlers = commandHandlers({ emit: () => {}, exportVocab: async () => ({ status: 'empty' }) })
  assert.equal(handlers.size, Object.keys(COMMANDS).length)
  assert.equal(handlers.has(IPC.VocabChanged), false)
  assert.equal(handlers.has('__proto__'), false)
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) as any
  for (const id of [-1, NaN, Infinity, '2', 0.1, null]) assert.throws(() => invoke(IPC.VocabDelete, id))
  assert.throws(() => invoke(IPC.VocabUpdateNote, 3, { note: '坏数据' }))
  assert.throws(() => invoke(IPC.SettingsSet, { window: { bounds: null } }))
  const updated = invoke(IPC.SettingsSet, { llm: { openai: { apiKey: 'test-only-key' } } })
  assert.equal(updated.llm.openai.hasApiKey, true)
  assert.equal('apiKey' in updated.llm.openai, false)
  assert.ok(!JSON.stringify(invoke(IPC.SettingsGet)).includes('test-only-key'))
  assert.throws(() => invoke(IPC.SettingsSet, { llm: { openai: { baseURL: 'https://other.invalid/v1' } } }), /重新填写/)
  const next = invoke(IPC.SettingsSet, { llm: { openai: { baseURL: 'https://other.invalid/v1', apiKey: '' } } })
  assert.equal(next.llm.openai.hasApiKey, false)
  assert.ok(invoke(IPC.StudySnapshot, 1).evaluatedAt > 1)
  assert.ok(invoke(IPC.VocabViewQuery, {}, 1).evaluatedAt > 1)
})

test('旧词库 JSON 跨块、跨版本迁入，保留词条和合法位置，不覆盖重复词，不恢复待收费任务', async () => {
  const keep = ready('existing')
  const old = sample('see', 721)
  old.note = '记忆'.repeat(50_001)
  old.phonetic = '旧版音标'.repeat(1025)
  old.pos = '旧版词性'.repeat(1025)
  const file = encode([old, sample('Existing', 2), sample('SEE', 3), { ...sample('spare', 4), status: 'pending' }])
  const preview = stage(file)
  assert.deepEqual(preview.preview, { total: 4, inserted: 2, skipped: 2, paused: 1, examples: ['see', 'spare'] })
  assert.equal(listVocab().length, 1)
  assert.equal(importer.finish(preview.token, false), null)
  assert.throws(() => importer.finish(preview.token, true), /失效/)
  const staged = stage(file)
  assert.deepEqual(importer.finish(staged.token, true), staged.preview)
  assert.throws(() => importer.finish(staged.token, true), /失效/)
  flushDatabase(true)
  await initDatabase()
  const words = listVocab({ sortBy: 'alpha' })
  assert.equal(words[0].id, keep)
  assert.equal(words[0].count, 1)
  assert.equal(words[0].note, '')
  assert.deepEqual({ ...words[1], id: old.id }, old)
  assert.notEqual(words[1].id, old.id)
  assert.equal(words[2].status, 'failed')
  assert.match(words[2].failReason, /手动/)
  assert.deepEqual(getReadingMarks(context), [{ start: 5, end: 8, text: 'saw' }])
  assert.deepEqual(getReadingMarks(context.toUpperCase()), [])
  assert.equal(hasVocabWord('See'), true)
  assert.equal(hasVocabWord('saw'), false)
  const again = stage(file)
  assert.equal(importer.finish(again.token, true)?.inserted, 0)
  assert.equal(listVocab().length, 3)
})

test('早期长短语可与普通词一起迁入，预览省略后半段，原词与位置完整保留', () => {
  const word = Array(60).fill('carry on').join(' ')
  const old = sample(word)
  const context = '🌱 ' + word + '.'
  const selection = { start: 3, end: 3 + word.length }
  old.contextSentence = context
  old.sources = [{ original: word, word, explanation: '旧版长短语', context, selection }]
  const staged = stage(encode([old, sample('another', 2)]))
  assert.deepEqual(staged.preview?.examples, [word.slice(0, 47) + '…', 'another'])
  assert.equal(importer.finish(staged.token, true)?.inserted, 2)
  const saved = listVocab().find(item => item.word === word)!
  assert.deepEqual({ ...saved, id: old.id }, old)
  assert.deepEqual(getReadingMarks(context), [{ ...selection, text: word }])
})

test('超限词库经离线分卷、逐卷确认和重启，备注与来源完整，跨卷重复词不覆盖', async () => {
  const first = { ...sample('first', 1), note: '🌱'.repeat(2_100_000) }
  const last = { ...sample('last', 2), note: '🌊'.repeat(2_100_000) }
  const source = new Blob([encode([first, last, sample('FIRST', 3)])])
  const parts = await splitVocabExport(source)
  assert.equal(parts.length, 2)
  for (const part of parts) {
    const preview = stage(await part.file.text())
    assert.equal(importer.finish(preview.token, true)?.inserted, 1)
  }
  flushDatabase(true)
  await initDatabase()
  const actual = listVocab({ sortBy: 'alpha' })
  assert.equal(actual.length, 2)
  for (const [i, expected] of [first, last].entries()) {
    assert.ok(actual[i].note === expected.note)
    assert.deepEqual(actual[i].sources, expected.sources)
    assert.equal(actual[i].count, expected.count)
  }
})

test('确认时只写入预览已同意且当前仍无的词，SQL 中途失败全部回滚', () => {
  const existing = ready('first')
  const pre = stage(encode([sample('first'), sample('second', 2), sample('third', 3), sample('last', 4)]))
  deleteVocab(existing)
  ready('second')
  getDb().run("CREATE TRIGGER reject_import BEFORE INSERT ON vocabulary WHEN NEW.word='last' BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  try { assert.throws(() => importer.finish(pre.token, true), /test failure/) }
  finally { getDb().run('DROP TRIGGER reject_import') }
  assert.equal(listVocab().length, 1)
  const saved = importer.finish(pre.token, true)
  assert.equal(saved?.inserted, 2)
  assert.deepEqual(listVocab({ sortBy: 'alpha' }).map(e => e.word), ['last', 'second', 'third'])
})

test('旧词库输入格式、长度、重复块与过期预览受校验，整份拒绝无半导入', () => {
  const valid = createVocabExport([sample('one'), sample('second', 2)], '0.3.0', new Date(now))
  assert.equal(parseVocabExport('\ufeff' + JSON.stringify(valid)).length, 2)
  const changes = [{ count: -1 }, { note: 1 }, { note: '\ud800' }, { word: 'x\0' }, { status: 'unknown' },
    { updatedAt: -3 }, { sources: [{ ...valid.entries[0].sources[0], selection: { start: 6, end: 7 } }] }]
  for (const patch of changes) {
    const bad = structuredClone(valid)
    Object.assign(bad.entries[1], patch)
    assert.throws(() => stage(JSON.stringify(bad)), /第 2 个/)
  }
  assert.throws(() => stage(JSON.stringify({ ...valid, schemaVersion: 2 })), /不匹配/)
  assert.throws(() => stage(JSON.stringify({ ...valid, entryCount: 0 })), /不匹配/)
  assert.throws(() => importer.stage({ offset: 0, text: 'x'.repeat(IMPORT_CHUNK_CHARS + 1), final: true }))
  const partial = importer.stage({ text: '{', offset: 0, final: false })
  assert.throws(() => importer.finish(partial.token, true), /尚未/)
  assert.throws(() => importer.stage({ token: partial.token, offset: 0, text: '}', final: true }), /顺序/)
  const newer = stage(encode([sample('new')]))
  assert.throws(() => importer.finish(partial.token, true), /失效/)
  importer.finish(newer.token, false)
  assert.deepEqual(listVocab(), [])
})

test('本地自然日学习统计区分有效评分、未测、到期与稍后排期，排除跳过、撤销和已删词', () => {
  const ids = ['alpha', 'bravo', 'charlie', 'delta', 'echo'].map(ready)
  addNormalizedVocab([{ word: 'pending', original: 'pending', explanation: '', context: '' }])
  getDb().run('UPDATE vocabulary SET created_at=?', [start(-1)])
  reviewTransaction(() => {
    for (const [index, due] of [start(-3), now + 1, start(6), start(7)].entries()) {
      const m = scheduleReview(null, 3, start(-4)).memory
      m.card.due = due
      saveReviewMemory(ids[index], m)
    }
    for (const [index, rating] of ([3, null, 1, 2, 4, 3] as const).entries()) {
      const id = String(index)
      saveReviewEvent({ id, sessionId: 'example', questionId: id, entryId: ids[0], commandRevision: 1,
        rating, at: [now, now, now, start(-27), start(-27) - 1, now + 1][index], before: null, after: null })
    }
    getDb().run("UPDATE review_events SET reverted=1 WHERE id='2'")
  })
  const snapshot = studySnapshot(now)
  assert.equal(snapshot.history.length, 28)
  assert.equal(snapshot.history[0].ratings[2], 1)
  assert.equal(snapshot.history[26].added, 6)
  assert.deepEqual(snapshot.history[27].ratings, { 1: 0, 2: 0, 3: 1, 4: 0 })
  assert.equal(snapshot.history.flatMap(day => Object.values(day.ratings)).reduce((a,b) => a+b), 2)
  assert.deepEqual(snapshot.schedule.map(day => day.count), [2, 0, 0, 0, 0, 0, 1])
  assert.deepEqual(snapshot.schedule.map(day => day.start), Array.from({ length: 7 }, (_, i) => start(i)))
  assert.equal(snapshot.dueNow, 1)
  assert.equal(snapshot.nextChangeAt, now + 1)
  assert.equal(studySnapshot(now + 1).nextChangeAt, start(1))
  assert.equal(snapshot.fresh, 1)
  assert.equal(snapshot.eligible, 5)
  assert.equal(snapshot.stages.unseen, 2)
  assert.deepEqual(studyPage({ kind: 'due', start: start(0), page: 0 }, now).items, [
    { word: 'alpha', at: start(-3), rating: null }, { word: 'bravo', at: now + 1, rating: null }
  ])
  assert.deepEqual(studyPage({ kind: 'reviews', start: start(0), page: 0 }, now).items,
    [{ word: 'alpha', at: now, rating: 3 }])
  assert.equal(studyPage({ kind: 'added', start: start(-1), page: 0 }, now).total, snapshot.history[26].added)
  assert.throws(() => studyPage({ kind: 'due', start: start(7), page: 0 }, now), /范围/)
  assert.throws(() => studyPage({ kind: 'added', start: start(-28), page: 0 }, now), /范围/)
  assert.throws(() => studyPage({ kind: 'reviews', start: now, page: 0 }, now), /范围/)
  assert.throws(() => studyPage({ kind: 'reviews', start: start(0), page: -1 }, now), /无效/)
  deleteVocab(ids[0])
  const after = studySnapshot(now)
  assert.equal(after.dueNow, 0)
  assert.equal(after.history[27].ratings[3], 0)
  assert.equal(after.history[26].added, 5)
  assert.equal(studyPage({ kind: 'reviews', start: start(0), page: 0 }, now).total, 0)
})

test('同日明细分页按时间和主键稳定排列，翻到末页后删除词条可收敛至上一页', () => {
  const ids = Array.from({ length: 32 }, (_, i) => ready('word' + String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26)))
  getDb().run('UPDATE vocabulary SET created_at=?', [now])
  const query = { kind: 'added', start: start(0), page: 0 } as const
  const first = studyPage(query, now)
  const last = studyPage({ ...query, page: 1 }, now)
  assert.equal(first.pages, 2)
  assert.equal(first.items.length, 30)
  assert.equal(new Set([...first.items, ...last.items].map(item => item.word)).size, 32)
  assert.deepEqual(last.items.map(item => item.word), ['wordAB', 'wordAA'])
  deleteVocab(ids[0])
  deleteVocab(ids[1])
  assert.equal(studyPage({ ...query, page: 1 }, now).page, 0)
})

test('长原文分段保留全文、标点和词序号，限制同时渲染的词数', () => {
  const text = '🌱 ' + 'We saw a fox.\n'.repeat(1600)
  const result = readingPages(text)
  assert.equal(result.count, 6400)
  assert.equal(result.pages.flat().map(t => t.text).join(''), text)
  result.pages.forEach((page, i) => {
    const words = page.filter(t => t.type === 'word')
    assert.ok(words.length <= WORDS_PER_PAGE)
    assert.equal(result.positions.get(words[0].start), i * WORDS_PER_PAGE)
  })
})
