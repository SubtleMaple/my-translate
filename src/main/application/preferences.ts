import type { Commands } from '../../shared/ipc'
import { sameActiveLlm } from '../../shared/llm'
import { mergeSettings, parseSettingsPatch } from '../../shared/settings'
import { checkProviderChange, settingsView } from '../../shared/settingsView'
import { getSettings, updateSettings } from '../settings'
import { modelSession } from '../services/modelSession'
import { pauseForModelChange } from '../services/vocabService'
import type { HostPorts } from './ports'

type SettingsCommands = Pick<Commands, 'getSettings' | 'setSettings' | 'setAlwaysOnTop' | 'setOpacity' | 'minimizeWindow' | 'closeWindow'>

export function preferences({ desktop }: HostPorts): SettingsCommands {
  const apply: SettingsCommands['setSettings'] = input => {
    const patch = parseSettingsPatch(input)
    if (patch.window?.bounds !== undefined) throw Error('仅窗口管理器可以更新位置')
    const current = getSettings()
    checkProviderChange(current, patch)
    if (patch.llm && !sameActiveLlm(current.llm, mergeSettings(current, patch).llm)) pauseForModelChange()
    const settings = updateSettings(patch)
    if (patch.llm) modelSession()
    if (patch.window?.alwaysOnTop !== undefined) desktop?.setAlwaysOnTop(settings.window.alwaysOnTop)
    if (patch.window?.opacity !== undefined) desktop?.setOpacity(settings.window.opacity)
    if (patch.ui?.minimal !== undefined) desktop?.setMinimal(settings.ui.minimal)
    return settingsView(settings)
  }
  return {
    getSettings: () => settingsView(getSettings()),
    setSettings: apply,
    setAlwaysOnTop: flag => { apply({ window: { alwaysOnTop: flag } }) },
    setOpacity: opacity => { apply({ window: { opacity } }) },
    minimizeWindow: () => desktop?.minimize(),
    closeWindow: () => desktop?.hide()
  }
}
