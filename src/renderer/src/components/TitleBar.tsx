import { Maximize2, Minus, Minimize2, Moon, Pin, Sun, X, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { BrandMark } from './BrandMark'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'

interface ActionProps {
  label: string
  icon: LucideIcon
  active?: boolean
  close?: boolean
  run: () => Promise<void> | void
}

function Action({ label, icon: Icon, active, close, run }: ActionProps) {
  return <button title={label} aria-label={label} aria-pressed={active}
    className={cn('no-drag inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
      active && 'bg-primary/10 text-primary', close && 'hover:bg-destructive hover:text-destructive-foreground')}
    onClick={() => void Promise.resolve(run()).catch(() => toast.error('操作失败，请重试'))}>
    <Icon className="size-[15px]" />
  </button>
}

export function TitleBar() {
  const desktop = window.api.platform !== 'android'
  const { dark, toggleDark } = useUiStore()
  const pinned = useSettingsStore(s => s.settings.window.alwaysOnTop)
  const minimal = useSettingsStore(s => s.settings.ui.minimal)
  const setPin = useSettingsStore(s => s.setAlwaysOnTop)
  const setMinimal = useSettingsStore(s => s.setMinimal)
  return <header className={cn('drag flex shrink-0 select-none items-center justify-between border-b bg-card pl-3 pr-1.5',
    minimal ? 'h-9' : 'h-[42px]')}>
    <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold">
      <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-primary text-primary-foreground">
        <BrandMark className="size-5" />
      </span>
      {!minimal && <span className="truncate tracking-tight">My Translate</span>}
      {window.api.preview && <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">预览</span>}
    </div>
    <div className="flex shrink-0 items-center gap-0.5">
      {desktop && <Action label={pinned ? '取消置顶' : '始终置顶'} icon={Pin} active={pinned} run={() => setPin(!pinned)} />}
      <Action label="切换深浅色" icon={dark ? Sun : Moon} run={toggleDark} />
      <Action label={minimal ? '退出极简模式' : '极简模式'} icon={minimal ? Maximize2 : Minimize2}
        active={minimal} run={() => setMinimal(!minimal)} />
      {desktop && <>
        <span className="mx-1 h-4 border-l" />
        <Action label="最小化" icon={Minus} run={() => window.api.minimizeWindow()} />
        <Action label="关闭（最小化到系统托盘）" icon={X} close run={() => window.api.closeWindow()} />
      </>}
    </div>
  </header>
}
