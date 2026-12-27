import { Unzip, UnzipInflate, unzipSync } from 'fflate'
import { MAX_CORPUS_BYTES, MAX_CORPUS_CHARS } from '../../../shared/corpus'

const PART = 'word/document.xml'
const MAX_ENTRIES = 16_384
const BLOCK_BYTES = 4096
const INVALID_ZIP = '无法解压 DOCX，请检查文件是否损坏、加密或正文过大。'

/**
 * Verify the directory without extracting images or allocating archive-supplied
 * sizes. Stream just the document part in small blocks and count actual output:
 * its declared size alone cannot bound the CPU work of a decompressor.
 */
export function documentXml(bytes: Uint8Array): Uint8Array {
  if (bytes.length > MAX_CORPUS_BYTES) throw Error(INVALID_ZIP)
  let expected = -1
  let entries = 0
  try {
    unzipSync(bytes, { filter: entry => {
      if (++entries > MAX_ENTRIES) throw Error()
      if (entry.name === PART) {
        if (expected !== -1 || !Number.isSafeInteger(entry.originalSize) ||
          entry.originalSize < 1 || entry.originalSize > MAX_CORPUS_BYTES ||
          entry.size > bytes.length || ![0, 8].includes(entry.compression)) throw Error()
        expected = entry.originalSize
      }
      return false
    } })
  } catch {
    throw Error(INVALID_ZIP)
  }
  if (expected < 0) throw Error('文件缺少 DOCX 正文。')

  const output = new Uint8Array(expected)
  let written = 0
  let complete = false
  let started = false
  let headers = 0
  const archive = new Unzip(entry => {
    if (++headers > MAX_ENTRIES) throw Error()
    if (entry.name !== PART) return
    if (started || (entry.originalSize !== undefined && entry.originalSize !== expected)) throw Error()
    started = true
    entry.ondata = (error, chunk, final) => {
      if (error || written + chunk.byteLength > output.length) throw Error()
      output.set(chunk, written)
      written += chunk.byteLength
      complete = final
    }
    entry.start()
  })
  archive.register(UnzipInflate)
  try {
    for (let offset = 0; !complete && offset < bytes.length; offset += BLOCK_BYTES) {
      const end = Math.min(offset + BLOCK_BYTES, bytes.length)
      archive.push(bytes.subarray(offset, end), end === bytes.length)
    }
    if (!complete || written !== expected) throw Error()
    return output
  } catch {
    throw Error(INVALID_ZIP)
  }
}

export function documentText(xml: string): string {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('DOCX 正文含不支持的文档声明。')
  // Guard the size of the DOM itself as well as the resulting plain text.
  let tags = 0
  for (let i = 0; i < xml.length; i++) {
    if (xml[i] === '<' && ++tags > 500_000) throw Error('DOCX 格式过于复杂，请另存为纯文本后导入。')
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const ns = doc.documentElement.namespaceURI
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement.localName !== 'document' ||
    !ns || !['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'].includes(ns)) {
    throw Error('DOCX 正文格式无效。')
  }
  // Formatting may split a word into many runs. Only paragraph boundaries,
  // tabs and explicit line breaks introduce a word separator.
  const parts: string[] = []
  let length = 0
  const nodes = doc.getElementsByTagNameNS(ns, '*')
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    let text: string
    if (node.localName === 't' && !node.childElementCount) text = node.textContent || ''
    else if (['p', 'tab', 'br', 'cr'].includes(node.localName)) text = ' '
    else continue
    length += text.length
    if (length > MAX_CORPUS_CHARS) throw Error('语料文字超过 200 万字符，请拆分文件后导入。')
    parts.push(text)
  }
  return parts.join('')
}
