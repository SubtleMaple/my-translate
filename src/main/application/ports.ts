import type { IpcChannel } from '../../shared/ipc'
import type { RendererApi } from '../../shared/types'

/** 与系统有关的副作用显式注入。手机端没有桌面窗口，保留同一组命令。 */
export interface HostPorts {
  emit(channel: IpcChannel, payload?: unknown): void
  exportVocab: RendererApi['exportVocab']
  desktop?: {
    setAlwaysOnTop(flag: boolean): void
    setOpacity(opacity: number): void
    setMinimal(flag: boolean): void
    minimize(): void
    hide(): void
  }
}
