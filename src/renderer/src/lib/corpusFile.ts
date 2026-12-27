import PdfWorker from './corpusPdf.worker?worker'
import DocxWorker from './corpusDocx.worker?worker'
import { countCorpusWords, MAX_CORPUS_BYTES } from '../../../shared/corpus'
import type { CorpusWord } from '../../../shared/types'
import { documentText } from './corpusDocx'

function decode(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes) }
  catch { throw Error('无法解码文字，请将文件另存为 UTF-8 或带 BOM 的 UTF-16。') }
}

function parseDocument(kind: 'PDF', bytes: ArrayBuffer, signal: AbortSignal): Promise<CorpusWord[]>
function parseDocument(kind: 'DOCX', bytes: ArrayBuffer, signal: AbortSignal): Promise<Uint8Array>
function parseDocument(kind: 'PDF' | 'DOCX', bytes: ArrayBuffer, signal: AbortSignal): Promise<CorpusWord[] | Uint8Array> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try { worker = kind === 'PDF' ? new PdfWorker() : new DocxWorker() }
    catch { return reject(Error(kind + ' 解析器无法启动。')) }
    const timer = setTimeout(() => fail(kind + ' 解析超时，请拆分文件后重试。'), kind === 'PDF' ? 90_000 : 15_000)
    const cancel = () => fail('导入已取消')
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker.terminate()
    }
    function fail(message: string) {
      finish()
      reject(Error(message))
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () => fail(kind + ' 解析器无法读取此文件。')
    worker.onmessage = ({ data }) => {
      if (data?.type !== 'corpus-result') return
      finish()
      if (data.error) reject(Error(data.error))
      else resolve(kind === 'PDF' ? data.words : data.xml)
    }
    try { worker.postMessage(bytes, [bytes]) }
    catch { fail('无法打开 ' + kind + '，请重新选择文件。') }
  })
}

function fileType(file: File): 'pdf' | 'docx' | 'text' {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'pdf' || file.type === 'application/pdf') return 'pdf'
  if (extension === 'docx' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx'
  if (['txt', 'md'].includes(extension || '') || ['text/plain', 'text/markdown'].includes(file.type)) return 'text'
  throw Error('请选择 TXT、Markdown、DOCX 或带文字层的 PDF。')
}

export async function readCorpusFile(file: File, signal = new AbortController().signal): Promise<CorpusWord[]> {
  const type = fileType(file)
  if (file.size > MAX_CORPUS_BYTES) throw Error('文件超过 16 MiB，请拆分后导入。')
  if (signal.aborted) throw Error('导入已取消')
  const bytes = await file.arrayBuffer().catch(() => { throw Error('无法读取文件，请检查访问权限后重试。') })
  if (signal.aborted) throw Error('导入已取消')
  if (bytes.byteLength > MAX_CORPUS_BYTES) throw Error('文件超过 16 MiB，请拆分后导入。')
  if (type === 'pdf') return parseDocument('PDF', bytes, signal)
  const text = type === 'docx'
    ? documentText(decode(await parseDocument('DOCX', bytes, signal)))
    : decode(new Uint8Array(bytes))
  if (text.includes('\0')) throw Error('无法读取此文本文件，请检查文件格式和编码。')
  return countCorpusWords(text)
}
