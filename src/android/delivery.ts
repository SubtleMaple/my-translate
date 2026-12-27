import { IPC, type IpcChannel } from '../shared/ipc'
import type { Handler } from '../main/application/commands'
import { flushDatabase } from './database'
import { decodeArguments } from './rpc'
import { createNoteReceiver, type NotePart } from './noteTransfer'

interface Request {
  id: string
  channel: string
  args: unknown[]
  undefinedArgs?: number[]
  notePart?: NotePart
}

const notes = createNoteReceiver()

// 设置有独立的原子文件。翻译和连接测试也不依赖词库，不能因一次词库写失败丢失终态。
// 其他命令默认走数据库持久化边界，包括以后新增的命令。
const independent = new Set<string>([
  IPC.SettingsGet, IPC.SettingsSet, IPC.WindowSetAlwaysOnTop, IPC.WindowSetOpacity,
  IPC.WindowMinimize, IPC.WindowClose, IPC.LlmTranslate, IPC.LlmTranslateAbort,
  IPC.LlmTestConnection, IPC.LlmLookupAbort, IPC.RecommendationAbort
])

export function emit(event: IpcChannel, value?: unknown) {
  if (event === IPC.VocabChanged || event === IPC.ReviewChanged) flushDatabase()
  AndroidHost.post(JSON.stringify({ event, value }))
}

export async function deliver(handlers: ReadonlyMap<string, Handler>, request: Request) {
  try {
    const handler = handlers.get(request.channel)
    if (!handler) throw Error('不支持的操作')
    let args = decodeArguments(request)
    if (request.notePart !== undefined) {
      if (request.channel !== IPC.VocabUpdateNote) throw Error('此操作不支持备注分段。')
      const result = notes.receive(args, request.notePart)
      if ('received' in result) {
        AndroidHost.post(JSON.stringify({ id: request.id, value: result.received }))
        return
      }
      args = result.args
    } else if (request.channel === IPC.VocabUpdateNote) notes.clear()
    const value = await handler(...args)
    if (!independent.has(request.channel)) flushDatabase()
    AndroidHost.post(JSON.stringify({ id: request.id, value }))
  } catch (error) {
    const message = error instanceof Error ? error.message : '操作失败'
    AndroidHost.post(JSON.stringify({ id: request.id, error: message }))
  }
}
