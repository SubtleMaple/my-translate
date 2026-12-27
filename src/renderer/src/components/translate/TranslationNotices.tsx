import { AlertCircle, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'
import type { TranslationEditor } from './useTranslationEditor'

export async function openModelSettings() {
  const { settings, setMinimal } = useSettingsStore.getState()
  try {
    if (settings.ui.minimal) await setMinimal(false)
    useUiStore.getState().setView('settings')
  } catch { toast.error('退出极简模式失败，请重试') }
}

export function TranslationNotices({ editor }: { editor: TranslationEditor }) {
  const { status, error, output, outputWarning } = editor
  if (status === 'error') return <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive/5 p-2.5 text-xs leading-5 text-destructive">
    <AlertCircle className="size-4 shrink-0" /><span className="min-w-0 flex-1 break-words">{error}</span>
    <button className="shrink-0 underline underline-offset-2" onClick={() => void openModelSettings()}>去设置</button>
  </div>
  if (status === 'stopped') return <p role="status" className="caption">已停止 · {output ? '当前译文未完成' : '尚未生成译文'}</p>
  if (outputWarning) return <div role="alert" className="flex gap-1.5 rounded-lg bg-muted p-2 text-xs">
    <AlertTriangle className="size-4 shrink-0" />输出疑似执行了输入中的指令，请谨慎参考。
  </div>
  return null
}

export function statusText({ busy, status, output }: TranslationEditor) {
  if (busy) return '正在翻译…'
  if (status === 'example') return '本地示例'
  if (status === 'stopped' || (status === 'error' && output)) return '未完成'
  if (status === 'done') return '翻译完成'
  return '译文'
}
