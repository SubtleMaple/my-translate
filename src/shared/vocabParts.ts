import { IMPORT_MAX_BYTES } from './types'
import { createVocabExport } from './vocabExport'
import { OversizedVocabText, validateVocabDocument, validateVocabEntry } from './vocabImport'

export const MAX_VOCAB_SOURCE_BYTES = 256 * 1024 * 1024
export type VocabPart = { file: Blob; name: string; count: number }
export class VocabPartsError extends Error {}

type Progress = (percent: number) => void
const encoder = new TextEncoder()

async function readSource(file: Blob, progress: Progress) {
  if (!file.size) throw new VocabPartsError('文件为空，请重新选择导出的 JSON 词库。')
  if (file.size > MAX_VOCAB_SOURCE_BYTES) throw new VocabPartsError('文件超过 256 MiB，无法在此工具中处理。')

  const decoder = new TextDecoder('utf-8', { fatal: true })
  let json = ''
  for (let offset = 0; offset < file.size;) {
    const end = Math.min(offset + 4 * 1024 * 1024, file.size)
    const bytes = await file.slice(offset, end).arrayBuffer()
    try { json += decoder.decode(bytes, { stream: end < file.size }) }
    catch { throw new VocabPartsError('文件编码无效，请选择 UTF-8 格式的 JSON 词库。') }
    offset = end
    progress(Math.floor(30 * offset / file.size))
  }
  try {
    const { version, exportedAt, entries } = validateVocabDocument(JSON.parse(json))
    // 分卷须沿用导出的版本和日期。只接受原应用写入的形式，不能复制任意文件头。
    if (typeof version !== 'string' || version.length > 80 || !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version) ||
        typeof exportedAt !== 'string' || new Date(exportedAt).toISOString() !== exportedAt) throw Error()
    return { version, exportedAt, entries }
  } catch {
    throw new VocabPartsError('文件格式、版本或词条总数不匹配，请选择 My Translate 导出的 v1 JSON。')
  }
}

/** 在独立 Worker 内运行。所有词条通过后才交付整组分卷，不跳过或拆分任何记录。 */
export async function splitVocabExport(file: Blob, progress: Progress = () => {}): Promise<VocabPart[]> {
  const { version, exportedAt, entries } = await readSource(file, progress)
  if (!entries.length) throw new VocabPartsError('这份词库没有词条，无需分卷。')
  const { entries: _empty, ...header } = createVocabExport([], version, new Date(exportedAt))
  const prefix = (count: number) => JSON.stringify({ ...header, entryCount: count }).slice(0, -1) + ',"entries":['
  const suffix = ']}'
  // 首尾固定开销，加上实际条数的十进制位数、词条字节数与分隔逗号。
  const overhead = encoder.encode(prefix(0) + suffix).length - 1
  const parts: VocabPart[] = []
  const rows: string[] = []
  let bytes = 0
  function flush() {
    const count = rows.length
    const file = new Blob([prefix(count), rows.join(','), suffix], { type: 'application/json' })
    if (file.size > IMPORT_MAX_BYTES) throw new VocabPartsError('分卷大小校验失败，请保留原文件。')
    parts.push({ file, count, name: '' })
    rows.length = 0
    bytes = 0
  }

  let last = 30
  for (let i = 0; i < entries.length; i++) {
    const tooLarge = () => new VocabPartsError(`第 ${i + 1} 个词条单独成卷也超过 16 MiB，无法完整迁入。请保留原文件。`)
    let row: string
    try { row = JSON.stringify(validateVocabEntry(entries[i])) }
    catch (error) {
      if (error instanceof OversizedVocabText) throw tooLarge()
      throw new VocabPartsError(`第 ${i + 1} 个词条格式或摘录位置无效，请重新导出词库。`)
    }
    entries[i] = null // 已写入分卷的原对象可以释放
    const size = encoder.encode(row).length
    if (overhead + 1 + size > IMPORT_MAX_BYTES) throw tooLarge()
    if (rows.length && overhead + String(rows.length + 1).length + bytes + 1 + size > IMPORT_MAX_BYTES) flush()
    bytes += (rows.length ? 1 : 0) + size
    rows.push(row)
    const percent = 40 + Math.floor(59 * (i + 1) / entries.length)
    if (percent > last) progress(last = percent)
  }
  flush()
  const stamp = exportedAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const pad = (n: number) => String(n).padStart(3, '0')
  parts.forEach((part, i) => {
    part.name = `my-translate-v1-${stamp}-${pad(i + 1)}-of-${pad(parts.length)}.json`
  })
  progress(100)
  return parts
}
