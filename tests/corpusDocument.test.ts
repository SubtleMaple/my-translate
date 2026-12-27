import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Zip, ZipDeflate, zipSync } from 'fflate'
import { documentText, documentXml } from '../src/renderer/src/lib/corpusDocx'
import { MAX_CORPUS_BYTES } from '../src/shared/corpus'

const part = 'word/document.xml'
const body = Buffer.from('<w:document>Chapter one</w:document>')

function streamedXml(data: Uint8Array): Buffer {
  const parts: Uint8Array[] = []
  const zip = new Zip((error, bytes) => {
    if (error) throw error
    parts.push(bytes)
  })
  const file = new ZipDeflate(part)
  zip.add(file)
  file.push(data.subarray(0, 10))
  file.push(data.subarray(10), true)
  zip.end()
  return Buffer.concat(parts)
}

test('DOCX 只展开主文档，支持存储、压缩与数据描述符，忽略超大附件', () => {
  const image = new Uint8Array(MAX_CORPUS_BYTES + 1)
  const withMedia = zipSync({ 'word/media/image.png': image, [part]: body })
  for (const data of [zipSync({ [part]: body }, { level: 0 }), withMedia, streamedXml(body)]) {
    assert.deepEqual(Buffer.from(documentXml(data)), body)
  }
})

test('DOCX 逐块展开跨压缩块的正文，包含多字节字符', () => {
  const xml = Buffer.from(Array.from({ length: 10_000 }, (_, index) => '<w:t>段落' + index + '</w:t>').join(''))
  const bytes = streamedXml(xml)
  assert.ok(bytes.length > 4096)
  assert.deepEqual(Buffer.from(documentXml(bytes)), xml)
})

test('DOCX 缺项、空文档、损坏和超大压缩包在解析 XML 前失败', () => {
  assert.throws(() => documentXml(zipSync({ 'other.xml': body })), /缺少 DOCX 正文/)
  assert.throws(() => documentXml(zipSync({ [part]: new Uint8Array() })), /无法解压 DOCX/)
  assert.throws(() => documentXml(Buffer.from('not a zip')), /无法解压 DOCX/)
  assert.throws(() => documentXml(new Uint8Array(MAX_CORPUS_BYTES + 1)), /无法解压 DOCX/)
})

test('DOCX 的解压上限同时约束目录中的长度和正文实际长度', () => {
  const huge = zipSync({ [part]: new Uint8Array(MAX_CORPUS_BYTES + 1) })
  assert.throws(() => documentXml(huge), /无法解压 DOCX/)

  const bytes = streamedXml(body)
  const entry = bytes.lastIndexOf(Buffer.from('PK\x01\x02'))
  assert.ok(entry > 0)
  for (const size of [body.length - 1, body.length + 1]) {
    const inconsistent = Buffer.from(bytes)
    inconsistent.writeUInt32LE(size, entry + 24)
    assert.throws(() => documentXml(inconsistent), /无法解压 DOCX/)
  }
})

test('DOCX 在构建 DOM 前拒绝额外声明和过多的格式节点', () => {
  assert.throws(() => documentText('<!DOCTYPE document><document/>'), /文档声明/)
  assert.throws(() => documentText('<!ENTITY example "text"><document/>'), /文档声明/)
  assert.throws(() => documentText('<w:t/>'.repeat(500_001)), /格式过于复杂/)
})
