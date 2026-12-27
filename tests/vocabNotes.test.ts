import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { reading } from '../src/main/application/reading'
import { getDb, initDatabase } from '../src/main/db/database'
import { flushDatabase } from '../src/main/db/persist'
import { getVocabById } from '../src/main/db/vocabRepo'
import { createNoteReceiver, sendNote } from '../src/android/noteTransfer'
import { deliver } from '../src/android/delivery'
import { IPC } from '../src/shared/ipc'
import { IMPORT_CHUNK_CHARS as CHUNK, IMPORT_MAX_BYTES } from '../src/shared/types'

const events: string[] = []
const commands = reading({
  emit: event => events.push(event),
  exportVocab: async () => ({ status: 'empty' })
})

before(async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'opencode', 'long-notes-'))
  await initDatabase()
  getDb().run("INSERT INTO vocabulary (id,word,word_lower,status,created_at,updated_at) VALUES(1,'test','test','ready',1,1)")
})
after(() => {
  flushDatabase(false, true)
  getDb().close()
})

test('备注支持超过十万字并保留空白，重启可读，NUL 和已删除词条不会报告成功', async () => {
  const long = '  \t' + '注'.repeat(100_001) + '🌿\r\n第二段\n '
  await commands.updateVocabNote(1, long)
  assert.equal(getVocabById(1)!.note, long)
  flushDatabase(false, true)
  await initDatabase()
  assert.equal(getVocabById(1)!.note, long)
  const previous = events.length
  assert.throws(() => commands.updateVocabNote(1, 'before\0after'), /NUL/)
  assert.throws(() => commands.updateVocabNote(1, '\uD800'), /Unicode/)
  assert.throws(() => commands.updateVocabNote(1, null as never), /文本/)
  assert.throws(() => commands.updateVocabNote(9999, 'missing'), /不存在/)
  assert.equal(getVocabById(1)!.note, long)
  assert.equal(events.length, previous)
  for (const note of ['   \n', '', '  short  ']) {
    await commands.updateVocabNote(1, note)
    assert.equal(getVocabById(1)!.note, note)
  }
})

test('Android 真实请求编解码和接收路径分段保存超过 1 MiB 的备注，跨块 emoji 完整，只写一次', async () => {
  const requests: string[] = []
  let writes = 0
  const ui = {
    AndroidUI: {
      post(raw: string) {
        requests.push(raw)
        void deliver(handlers, JSON.parse(raw))
      }
    },
    receiveHost: (_message: unknown) => {}
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>([
    [IPC.VocabUpdateNote, (id, text) => {
      writes++
      return commands.updateVocabNote(id as number, text as string)
    }]
  ])
  Object.assign(globalThis, {
    window: ui,
    AndroidHost: { post: (raw: string) => ui.receiveHost(JSON.parse(raw)) }
  })
  const { ipcRenderer } = await import('../src/android/rendererBridge')
  const note = 'a'.repeat(CHUNK - 1) + '🦋' + '\u0001'.repeat(200_000) + '字'.repeat(1_050_000) + '\t\n '
  const before = events.length
  await ipcRenderer.invoke(IPC.VocabUpdateNote, 1, note)
  assert.equal(writes, 1)
  assert.equal(events.length, before + 1)
  assert.equal(getVocabById(1)!.note, note)
  assert.ok(requests.length > 16)
  assert.equal(JSON.parse(requests[0]).args[1].length, CHUNK - 1)
  assert.ok(JSON.parse(requests[1]).args[1].startsWith('🦋'))
  for (const request of requests) {
    assert.ok(request.length < 1024 * 1024 && Buffer.byteLength(request) < 1024 * 1024)
    assert.equal(JSON.parse(request).channel, IPC.VocabUpdateNote)
    assert.doesNotMatch(JSON.parse(request).args[1], /[\ud800-\udfff]/u)
  }

  await assert.rejects(ipcRenderer.invoke(IPC.VocabUpdateNote, 1, 'a'.repeat(CHUNK) + '\0'), /NUL/)
  assert.equal(writes, 1)
  assert.equal(getVocabById(1)!.note, note)
  requests.length = 0
  await ipcRenderer.invoke(IPC.VocabUpdateNote, 1, ' short ')
  assert.equal(requests.length, 1)
  assert.equal('notePart' in JSON.parse(requests[0]), false)
  assert.equal(getVocabById(1)!.note, ' short ')
})

test('Android 备注传输拒绝乱序、错词、截断、超限、过期和重复块，旧操作不污染新操作', async () => {
  let now = 0
  const notes = createNoteReceiver(() => now)
  const first = 'x'.repeat(CHUNK)
  const part = { token: 'original', offset: 0, total: CHUNK + 2 }
  const tail = { ...part, offset: CHUNK }
  const begin = () => assert.deepEqual(notes.receive([1, first], part), { received: CHUNK })
  try {
    assert.throws(() => notes.receive([1, 'a'], tail), /中断/)
    begin()
    assert.throws(() => notes.receive([1, first], part), /中断/)
    begin()
    assert.throws(() => notes.receive([1, 'xx'], { ...tail, offset: CHUNK - 1 }), /中断/)
    begin()
    assert.throws(() => notes.receive([2, 'xx'], tail), /中断/)
    begin()
    assert.throws(() => notes.receive([1, 'x'], tail), /中断/)
    begin()
    now += 10 * 60_000
    assert.throws(() => notes.receive([1, 'xx'], tail), /过期/)
    assert.throws(() => notes.receive([1, first], { ...part, total: IMPORT_MAX_BYTES + 1 }), /16 MiB/)
    // A UTF-16 length below the limit can still exceed the UTF-8 budget.
    const chinese = '字'.repeat(CHUNK)
    const total = Math.ceil(IMPORT_MAX_BYTES / 3) + 1
    assert.throws(() => {
      for (let offset = 0; offset < total; offset += CHUNK) {
        notes.receive([1, chinese.slice(0, total - offset)], { token: 'large', offset, total })
      }
    }, /16 MiB/)
    assert.throws(() => notes.receive([1, first + 'a'], part), /无效/)
    assert.throws(() => notes.receive([1, 'a'.repeat(CHUNK - 1) + '\ud800'], part), /Unicode/)
    begin()
    notes.receive([2, first], { ...part, token: 'new' })
    assert.throws(() => notes.receive([1, 'xx'], tail), /中断/)
    assert.deepEqual(notes.receive([2, 'ok'], { ...tail, token: 'new' }), { args: [2, first + 'ok'] })
    assert.throws(() => notes.receive([2, 'ok'], { ...tail, token: 'new' }), /中断/)
    await assert.rejects(sendNote(first + 'x', async () => -1), /中断/)
  } finally {
    notes.clear()
  }
})
