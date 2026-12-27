import type { AppSettings, ApiType, LlmProviderConfig, ProviderView, SettingsViewData, DeepPartial } from './types'

function providerView({ baseURL, apiKey, model, thinking }: LlmProviderConfig): ProviderView {
  return { baseURL, hasApiKey: Boolean(apiKey), model, thinking }
}

export function settingsView({ llm, ui, window, vocab }: AppSettings): SettingsViewData {
  return {
    ui, window, vocab,
    llm: { type: llm.type, openai: providerView(llm.openai), anthropic: providerView(llm.anthropic) }
  }
}

export function isConfigured({ llm }: SettingsViewData): boolean {
  const provider = llm[llm.type]
  return Boolean(provider.hasApiKey && provider.baseURL && provider.model)
}

export function sameProviderAddress(before: string, next: string) {
  if (before === next) return true
  try {
    const from = new URL(before)
    const to = new URL(next)
    return from.origin !== 'null' && from.origin === to.origin && !to.username && !to.password
      && from.pathname.replace(/\/+$/, '') === to.pathname.replace(/\/+$/, '')
      && from.search === to.search && from.hash === to.hash
  } catch { return false }
}

export function checkProviderChange(settings: AppSettings, patch: DeepPartial<AppSettings>) {
  for (const type of ['openai', 'anthropic'] as ApiType[]) {
    const change = patch.llm?.[type]
    const saved = settings.llm[type]
    if (saved.apiKey && change?.baseURL !== undefined && change.apiKey === undefined &&
      !sameProviderAddress(saved.baseURL, change.baseURL)) {
      throw Error('服务地址已改变，请重新填写 API Key 或移除原密钥。')
    }
  }
}
