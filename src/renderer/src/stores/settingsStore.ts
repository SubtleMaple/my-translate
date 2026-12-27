import { create } from 'zustand'
import { errorMessage } from '@/lib/message'
import { settingsView } from '@shared/settingsView'
import { DEFAULT_SETTINGS, type AppSettings, type DeepPartial, type SettingsViewData,
  type TestConnectionResult, type VocabSortBy } from '@shared/types'

type ProviderAction = 'switch' | 'save' | 'test'

type SettingsState = {
  settings: SettingsViewData
  loaded: boolean
  loadError: boolean
  providerPending: ProviderAction | null
  providerResult: TestConnectionResult | null
  clearProviderResult: () => void
  load: () => Promise<void>
  applyProvider: (llm: DeepPartial<AppSettings['llm']>, action: ProviderAction) => Promise<boolean>
  setAlwaysOnTop: (flag: boolean) => Promise<void>
  setOpacity: (value: number) => Promise<void>
  setMinimal: (flag: boolean) => Promise<void>
  setAppearance: (patch: Partial<Pick<AppSettings['ui'], 'theme' | 'palette'>>) => Promise<void>
  setVocabSortBy: (sortBy: VocabSortBy) => Promise<void>
  setVocabDisplay: (patch: Partial<Pick<AppSettings['vocab'], 'view' | 'cloudMetric'>>) => Promise<void>
  syncAlwaysOnTop: (flag: boolean) => void
}

type Patch = DeepPartial<AppSettings>

// 只提前显示用户偏好。模型地址和密钥必须等服务成功保存后才生效。
function preview(settings: SettingsViewData, patch: Patch): SettingsViewData {
  return {
    llm: settings.llm,
    window: { ...settings.window, ...patch.window },
    ui: { ...settings.ui, ...patch.ui },
    vocab: { ...settings.vocab, ...patch.vocab }
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => {
  let confirmed = settingsView(DEFAULT_SETTINGS)
  const pending: Patch[] = []
  let writing = Promise.resolve()
  let loadId = 0
  const publish = () => set({ settings: pending.reduce<SettingsViewData>(preview, confirmed) })

  // 顺序提交，失败后移除本次变更，再叠加排队中的偏好。连续两次失败也能恢复最后成功值。
  function save(patch: Patch) {
    if (!pending.length) confirmed = get().settings
    pending.push(patch)
    publish()
    const operation = writing.then(async () => {
      try {
        const saved = await window.api.setSettings(patch)
        confirmed = preview(confirmed, patch)
        if (patch.llm) confirmed = { ...confirmed, llm: saved.llm }
      } finally {
        pending.shift()
        publish()
      }
    })
    writing = operation.catch(() => {})
    return operation
  }

  return {
    settings: confirmed, loaded: false, loadError: false, providerPending: null, providerResult: null,
    async load() {
      const request = ++loadId
      set({ loadError: false })
      try {
        const data = await window.api.getSettings()
        if (request !== loadId) return
        confirmed = data
        set({ settings: data, loaded: true })
      } catch {
        if (request === loadId) set({ loadError: true })
      }
    },
    clearProviderResult: () => set({ providerResult: null }),
    // 锁定从保存到测试完成的全过程。切页不能释放此锁或丢失结果。
    // 状态中只保留脱敏配置。测试失败也应清除已成功保存的草稿。
    async applyProvider(llm, action) {
      if (get().providerPending) return false
      set({ providerPending: action, providerResult: null })
      let saved = false
      try {
        await save({ llm })
        saved = true
        if (action === 'test') set({ providerResult: await window.api.testConnection() })
        if (action === 'save') set({ providerResult: { ok: true, message: '设置已保存' } })
      } catch (error) {
        set({ providerResult: { ok: false, message: errorMessage(error) } })
      } finally {
        set({ providerPending: null })
      }
      return saved
    },
    setAlwaysOnTop: alwaysOnTop => save({ window: { alwaysOnTop } }),
    setOpacity: opacity => save({ window: { opacity } }),
    setMinimal: minimal => save({ ui: { minimal } }),
    setAppearance: ui => save({ ui }),
    setVocabSortBy: sortBy => save({ vocab: { sortBy } }),
    setVocabDisplay: vocab => save({ vocab }),
    syncAlwaysOnTop(alwaysOnTop) {
      confirmed = preview(confirmed, { window: { alwaysOnTop } })
      publish()
    }
  }
})
