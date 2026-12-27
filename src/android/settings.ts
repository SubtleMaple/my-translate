import type { AppSettings, DeepPartial } from '../shared/types'
import { mergeSettings, parseSettingsPatch, readSettingsFile } from '../shared/settings'
import { readStored, writeStored } from './native'

export { mergeSettings }

let cache: AppSettings | undefined

export function getSettings(): AppSettings {
  if (cache) return cache
  const stored = readStored('settings')
  try {
    cache = readSettingsFile(stored === null ? {} : JSON.parse(stored))
  } catch {
    throw Error('无法读取设置，原文件已保留')
  }
  return cache
}

export function updateSettings(patch: DeepPartial<AppSettings>): AppSettings {
  const next = mergeSettings(getSettings(), parseSettingsPatch(patch))
  // Native encryption and AtomicFile must succeed before publishing this state.
  writeStored('settings', JSON.stringify(next))
  cache = next
  return next
}
