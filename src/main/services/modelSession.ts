import { randomUUID } from 'node:crypto'
import { sameActiveLlm } from '../../shared/llm'
import type { LlmSettings } from '../../shared/types'
import { getSettings } from '../settings'

let active: Readonly<{ settings: LlmSettings; revision: string }> | undefined

/**
 * 设置以替换对象的方式发布。只为生效配置的变化换号，包括更换密钥或切换后又切回。
 * 跨批任务只携带随机版本。版本与密钥无关，禁止写入检查点或词库。
 */
export function modelSession() {
  const settings = getSettings().llm
  if (active?.settings !== settings) {
    const revision = active && sameActiveLlm(active.settings, settings) ? active.revision : randomUUID()
    active = { settings, revision }
  }
  return active
}
