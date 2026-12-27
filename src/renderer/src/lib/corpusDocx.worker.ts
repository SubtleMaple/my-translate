import { documentXml } from './corpusDocx'

// Keep archive traversal and decompression off the UI thread. The caller can
// terminate this worker even when an invalid archive stalls the ZIP decoder.
self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const xml = documentXml(new Uint8Array(data))
    self.postMessage({ type: 'corpus-result', xml }, { transfer: [xml.buffer] })
  } catch (error) {
    self.postMessage({
      type: 'corpus-result',
      error: error instanceof Error ? error.message : '无法解压 DOCX，请检查文件是否完整。'
    })
  }
}
