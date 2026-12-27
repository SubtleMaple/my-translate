import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { IMPORT_MAX_BYTES, type VocabEntry } from '../src/shared/types'
import { createVocabExport, serializeVocabExport } from '../src/shared/vocabExport'
import { parseVocabExport } from '../src/shared/vocabImport'
import { MAX_VOCAB_SOURCE_BYTES, splitVocabExport } from '../src/shared/vocabParts'

const date = new Date('2026-01-02T03:04:05.006Z')
const version = '0.2.0'
const source = (entries: VocabEntry[]) => createVocabExport(entries, version, date)
const blob = (value: unknown) => new Blob([JSON.stringify(value)])
function sample(id: number, word = 'carry on'): VocabEntry {
  const context = '📖 ' + word + '.'
  return {
    id, word, status: 'ready', count: 3, contextSentence: context, brief: '示例', phonetic: '/a/', pos: 'v.',
    detail: '### 释义\r\n中文、"引号"、逗号，🌱', note: ' 原文\n</script>\t保留 ', failReason: '',
    createdAt: 0, updatedAt: date.getTime(),
    sources: [{ word, original: word, context, explanation: '完整记录', selection: { start: 3, end: word.length + 3 } }]
  }
}

test('离线分卷保留 v1 字段、早期长短语、重复项与顺序，剔除嵌套未知属性', async () => {
  const long = sample(2, Array(100).fill('carry on').join(' '))
  const expected = source([sample(1), long, sample(1), { ...sample(3), status: 'pending' },
    { ...sample(4), status: 'failed', failReason: '失败原因' }])
  const input = structuredClone(expected)
  const row = input.entries[0]
  for (const obj of [input, input.application, input.selectionOffsets, row, row.sources[0], row.sources[0].selection]) {
    Object.assign(obj!, { settings: { apiKey: 'synthetic-private-field' } })
  }
  const parts = await splitVocabExport(new Blob(['\ufeff', JSON.stringify(input, null, 2)]))
  assert.equal(parts.length, 1)
  assert.equal(parts[0].count, expected.entryCount)
  assert.equal(parts[0].file.type, 'application/json')
  assert.equal(parts[0].name, 'my-translate-v1-20260102-030405-001-of-001.json')
  const json = await parts[0].file.text()
  assert.ok(!json.includes('synthetic-private-field'))
  assert.deepEqual(JSON.parse(json), expected)
  assert.deepEqual(parseVocabExport(json), expected.entries)
})

test('真实 16 MiB 边界计入 UTF-8、多位总数与逗号，原文件仍被应用拒绝，各卷可独立迁入', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => sample(i + 1))
  rows[0].note = '🌱'
  // 让表情跨越 4 MiB 读取边界，同时让前十个词条恰好占满一卷。
  const initial = JSON.stringify(source([...rows, sample(1)]))
  const start = Buffer.byteLength(initial.slice(0, initial.indexOf('"note":"') + 8))
  rows[0].note = 'x'.repeat(4 * 1024 * 1024 - start - 1) + '🌱'
  rows[1].note += 'y'.repeat(IMPORT_MAX_BYTES - Buffer.byteLength(JSON.stringify(source(rows))))
  const all = [...rows, sample(1)]
  const text = JSON.stringify(source(all))
  assert.throws(() => parseVocabExport(text), /16 MiB/)
  const progress: number[] = []
  const parts = await splitVocabExport(new Blob([text]), percent => progress.push(percent))
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b))
  assert.equal(progress.at(-1), 100)
  assert.deepEqual(parts.map(part => part.count), [10, 1])
  assert.equal(parts[0].file.size, IMPORT_MAX_BYTES)
  assert.match(parts[1].name, /002-of-002\.json$/)
  for (const [i, part] of parts.entries()) {
    const json = await part.file.text()
    assert.equal(Buffer.byteLength(json), part.file.size)
    assert.deepEqual(parseVocabExport(json), i ? [all[10]] : rows)
  }
})

test('单条超过限制，无论是多字节还是超长文本都提示序号，拒绝整批', async () => {
  const oversized = sample(2)
  for (const value of ['中'.repeat(Math.ceil(IMPORT_MAX_BYTES / 3)), 'a'.repeat(IMPORT_MAX_BYTES + 1)]) {
    oversized.detail = value
    await assert.rejects(splitVocabExport(blob(source([sample(1), oversized]))), /第 2 个词条.*16 MiB/)
  }
})

test('分卷先检查文件上限，再拒绝空文件、错误编码、非导出头与无效位置，不显示原文', async () => {
  await assert.rejects(splitVocabExport({ size: MAX_VOCAB_SOURCE_BYTES + 1 } as Blob), /256 MiB/)
  await assert.rejects(splitVocabExport(new Blob()), /为空/)
  await assert.rejects(splitVocabExport(new Blob([Uint8Array.of(0x7b, 0xf0, 0x9f)])), /UTF-8/)
  await assert.rejects(splitVocabExport(blob(source([]))), /没有词条/)
  const valid = source([sample(1), sample(2)])
  for (const patch of [{ schemaVersion: 2 }, { entryCount: 3 }, { exportedAt: 'arbitrary' },
    { application: { name: 'My Translate', version: '../settings' } }, { timestampUnit: 'seconds' }]) {
    await assert.rejects(splitVocabExport(blob({ ...valid, ...patch })), /格式、版本/)
  }
  valid.entries[1].sources[0].selection!.start++
  await assert.rejects(splitVocabExport(blob(valid)), /第 2 个词条.*位置无效/)
  const malformed = serializeVocabExport([sample(1)], 'json', version, date).replace('示例', '"private-marker"')
  await assert.rejects(splitVocabExport(new Blob([malformed])), (e: Error) => {
    assert.match(e.message, /v1 JSON/)
    assert.doesNotMatch(e.message, /private-marker|carry on|SyntaxError/)
    return true
  })
})
