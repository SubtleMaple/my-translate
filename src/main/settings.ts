import { app, safeStorage } from 'electron'
import { join } from 'node:path'

import { mergeSettings, parseSettingsPatch, readSettingsFile } from '../shared/settings'
import type { AppSettings, DeepPartial } from '../shared/types'
import { deferredSave, readOptionalFile, replaceFile } from './storage'

const PROVIDERS = ['openai', 'anthropic'] as const
const SAVE_ERROR = '设置尚未保存。请检查磁盘空间和写入权限。'
const KEY_ERROR = '无法读取或保护模型密钥。请使用原 Windows 账户检查设置，原文件已保留。'

type Vault = Pick<typeof safeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>
interface SettingsFile {
  read(): string | null
  write(value: string): void
}

function serialize(settings: AppSettings, vault: Vault): string {
  const { llm } = settings
  let protectedKeys: { version: 1; data: string } | undefined
  if (PROVIDERS.some(type => llm[type].apiKey)) {
    try {
      if (!vault.isEncryptionAvailable()) throw Error()
      // Bind each key to its saved endpoint. A changed URL in a copied/edited
      // file must not silently redirect requests carrying an existing secret.
      const secrets = PROVIDERS.map(type => [type, llm[type].baseURL, llm[type].apiKey])
      const bytes = vault.encryptString(JSON.stringify(secrets))
      if (!bytes.length) throw Error()
      protectedKeys = { version: 1, data: bytes.toString('base64') }
    } catch {
      throw Error(KEY_ERROR)
    }
  }
  return JSON.stringify({
    ...settings,
    llm: {
      type: llm.type,
      openai: { ...llm.openai, apiKey: '' },
      anthropic: { ...llm.anthropic, apiKey: '' }
    },
    protectedKeys
  }, null, 2)
}

function deserialize(contents: string | null, vault: Vault) {
  let raw
  try {
    raw = contents === null ? {} : JSON.parse(contents)
  } catch {
    // JSON parse errors may quote part of a legacy plaintext API key.
    throw Error('设置文件格式错误，请检查 settings.json，原文件已保留。')
  }
  const settings = readSettingsFile(raw)
  const plaintext = PROVIDERS.some(type => settings.llm[type].apiKey)
  if (raw.protectedKeys === undefined) return { settings, migrate: plaintext }
  try {
    const { version, data } = raw.protectedKeys
    if (plaintext || version !== 1 || typeof data !== 'string' || !data || !vault.isEncryptionAvailable()) throw Error()
    const bytes = Buffer.from(data, 'base64')
    if (bytes.toString('base64') !== data) throw Error()
    const secrets = JSON.parse(vault.decryptString(bytes))
    if (!Array.isArray(secrets) || secrets.length !== PROVIDERS.length) throw Error()
    PROVIDERS.forEach((type, index) => {
      const [provider, url, apiKey] = secrets[index]
      if (provider !== type || typeof apiKey !== 'string' || (apiKey && settings.llm[type].baseURL !== url)) throw Error()
      settings.llm[type].apiKey = apiKey
    })
    parseSettingsPatch({ llm: settings.llm })
  } catch {
    throw Error(KEY_ERROR)
  }
  return { settings, migrate: false }
}

/** One cache per user profile. Credentials are published only after a successful
 * synchronous, encrypted replacement. Frequent display edits are coalesced.
 */
export function createDesktopSettings(file: SettingsFile, vault: Vault) {
  let cache: AppSettings | undefined
  function save(settings: AppSettings): void {
    const contents = serialize(settings, vault)
    try { file.write(contents) }
    catch { throw Error(SAVE_ERROR) }
  }

  const preferences = deferredSave(300, () => {
    if (cache) save(cache)
  }, SAVE_ERROR)

  function loadSettings(): AppSettings {
    if (cache) return cache
    const { settings, migrate } = deserialize(file.read(), vault)
    if (migrate) save(settings)
    cache = settings
    return settings
  }

  function updateSettings(patch: DeepPartial<AppSettings>): AppSettings {
    const valid = parseSettingsPatch(patch)
    const next = mergeSettings(loadSettings(), valid)
    if (valid.llm) {
      save(next)
      preferences.clear()
    } else {
      preferences.markDirty()
    }
    cache = next
    return next
  }

  return { loadSettings, updateSettings, flushSettings: () => preferences.flush() }
}

const settingsPath = () => join(app.getPath('userData'), 'settings.json')
export const { loadSettings, updateSettings, flushSettings } = createDesktopSettings({
  read: () => readOptionalFile(settingsPath())?.toString('utf8') ?? null,
  write: contents => replaceFile(settingsPath(), contents)
}, safeStorage)
export const getSettings = loadSettings
