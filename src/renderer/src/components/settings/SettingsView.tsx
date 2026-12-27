import { Monitor, Moon, Sun, Check } from 'lucide-react'
import { toast } from 'sonner'
import type { ThemePalette } from '@shared/types'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useSettingsStore } from '@/stores/settingsStore'
import { cn } from '@/lib/utils'
import { ProviderSettings } from './ProviderSettings'
import { ImportVocabulary } from './ImportVocabulary'

const palettes: [ThemePalette, string][] = [['bamboo', '青竹'], ['indigo', '靛蓝'], ['iris', '鸢尾'], ['amber', '琥珀'], ['cinnabar', '朱砂'], ['graphite', '石墨']]
const modes = [['system', '系统', Monitor], ['light', '浅色', Sun], ['dark', '深色', Moon]] as const
function persist(change: Promise<void>) {
  void change.catch(() => toast.error('偏好保存失败，已恢复上次设置'))
}

function Appearance() {
  const { settings: { ui }, setAppearance, setMinimal } = useSettingsStore()
  return <section className="sheet space-y-4 p-4 sm:p-5" aria-labelledby="appearance">
    <h2 className="section-title" id="appearance">外观</h2>
    <div className="segment" role="group" aria-label="明暗模式">
      {modes.map(([value, label, Icon]) => <button key={value} aria-pressed={value === ui.theme} onClick={() => persist(setAppearance({ theme: value }))}><Icon className="size-4" />{label}</button>)}
    </div>
    <div role="group" aria-label="主题色" className="grid grid-cols-3 gap-2">
      {palettes.map(([key, name]) => <button key={key} data-palette={key} aria-pressed={key === ui.palette}
        className={cn('flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-1 text-xs hover:bg-accent', key === ui.palette && 'border-primary bg-primary/5')}
        onClick={() => persist(setAppearance({ palette: key }))}>
        <span className="grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">{key === ui.palette && <Check className="size-3.5" />}</span>{name}
      </button>)}
    </div>
    <div className="flex items-center justify-between gap-4 border-t pt-3">
      <div><Label htmlFor="minimal">极简模式</Label><p className="caption">同一处切换原文和译文，隐藏导航。</p></div>
      <Switch id="minimal" checked={ui.minimal} onCheckedChange={flag => persist(setMinimal(flag))} />
    </div>
  </section>
}

function WindowSettings() {
  const { settings: { window: prefs }, setAlwaysOnTop, setOpacity } = useSettingsStore()
  const opacity = Math.round(prefs.opacity * 100)
  return <section className="sheet space-y-4 p-4 sm:p-5" aria-labelledby="window-settings">
    <h2 className="section-title" id="window-settings">悬浮窗</h2>
    <div className="flex items-center justify-between"><Label htmlFor="pin">始终置顶</Label>
      <Switch id="pin" checked={prefs.alwaysOnTop} onCheckedChange={flag => persist(setAlwaysOnTop(flag))} />
    </div>
    <div className="flex items-center justify-between text-sm"><span id="opacity-label">窗口透明度</span><span className="font-medium tabular-nums">{opacity}%</span></div>
    <Slider aria-labelledby="opacity-label" min={50} max={100} step={1} value={[opacity]} onValueChange={([value]) => persist(setOpacity(value / 100))} />
    <p className="caption">关闭窗口会隐藏到托盘。要彻底退出，请使用托盘菜单。</p>
  </section>
}

export function SettingsView() {
  const mobile = window.api.platform === 'android'
  return <div className="page-shell max-w-5xl">
    <h1 className="page-title">设置</h1>
    <div className="grid min-w-0 items-start gap-4 md:grid-cols-[1.15fr_1fr]">
      <ProviderSettings />
      <div className="min-w-0 space-y-4">
        <Appearance />
        {!mobile && <WindowSettings />}
        <ImportVocabulary />
        <p className="caption px-1">词库仅保存在这台设备上。{mobile ? '请使用 HTTPS，清除应用数据或卸载前请先导出词条。' : '可在生词本导出全部词条。'}</p>
      </div>
    </div>
  </div>
}
