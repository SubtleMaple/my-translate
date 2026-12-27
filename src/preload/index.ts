import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { COMMANDS, IPC, type CommandName, type IpcChannel } from '../shared/ipc'
import type { RendererApi, TranslateChunkPayload, TranslateDonePayload, TranslateErrorPayload } from '../shared/types'

// 通道名来自共用白名单并封闭在函数中，不向 UI 暴露任意 invoke 或 Electron 事件。
const commands = Object.fromEntries(
  Object.entries(COMMANDS).map(([method, channel]) => [
    method, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
  ])
) as Pick<RendererApi, CommandName>

function subscribe<T>(channel: IpcChannel, receive: (value: T) => void) {
  const listener = (_event: IpcRendererEvent, value: T) => receive(value)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

const api: RendererApi = {
  platform: process.platform,
  preview: window.location.hash === '#preview',
  ...commands,
  onVocabChanged: cb => subscribe(IPC.VocabChanged, cb),
  onReviewChanged: cb => subscribe(IPC.ReviewChanged, cb),
  onAlwaysOnTopChanged: cb => subscribe(IPC.WindowAlwaysOnTopChanged, cb),
  onTranslateEvent(cb) {
    const stops = [
      subscribe<TranslateChunkPayload>(IPC.LlmTranslateChunk, p => cb({ ...p, type: 'chunk' })),
      subscribe<TranslateDonePayload>(IPC.LlmTranslateDone, p => cb({ ...p, type: 'done' })),
      subscribe<TranslateErrorPayload>(IPC.LlmTranslateError, p => cb({ ...p, type: 'error' }))
    ]
    return () => stops.forEach(stop => stop())
  }
}

contextBridge.exposeInMainWorld('api', api)
