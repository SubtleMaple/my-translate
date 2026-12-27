import { splitVocabExport, VocabPartsError, type VocabPart } from '../shared/vocabParts'

export type SplitMessage =
  | { type: 'progress'; percent: number }
  | { type: 'ready'; parts: VocabPart[] }
  | { type: 'error'; message: string }

function send(message: SplitMessage) { self.postMessage(message) }

self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const parts = await splitVocabExport(event.data, percent => send({ type: 'progress', percent }))
    send({ type: 'ready', parts })
  } catch (error) {
    // 浏览器的文件异常和 JSON.parse 的错误可能携带路径或片段，只传递明确的本地提示。
    send({ type: 'error', message: error instanceof VocabPartsError
      ? error.message : '未能读取词库。请确认原文件仍可访问，并关闭其他大文件后重试。' })
  }
}
