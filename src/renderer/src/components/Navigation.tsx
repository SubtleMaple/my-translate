import { useEffect } from 'react'
import { BookMarked, ChartNoAxesCombined, Languages, Search, Settings2 } from 'lucide-react'
import { useUiStore, type AppView } from '@/stores/uiStore'
import { useReviewStore } from '@/stores/reviewStore'
import { cn } from '@/lib/utils'

const items = [
  ['translate', '翻译', Languages],
  ['lookup', '查词', Search],
  ['vocab', '生词本', BookMarked],
  ['study', '学习', ChartNoAxesCombined],
  ['settings', '设置', Settings2]
] as const

export function Navigation({ active }: { active: AppView }) {
  const setView = useUiStore(s => s.setView)
  const isReviewing = useReviewStore(s => s.visible && s.session?.status === 'active')
  const mobile = window.api.platform === 'android'
  useEffect(() => {
    if (mobile) return
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        document.querySelector('[role="dialog"], [role="listbox"]')) return
      const item = items[Number(event.key) - 1]
      if (item) {
        event.preventDefault()
        setView(item[0])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobile, setView])

  return <nav aria-label="主导航" className="main-nav">
    {items.map(([key, name, Icon], index) => <button
      key={key} type="button" aria-current={key === active ? 'page' : undefined}
      title={mobile ? name : name + ' (Ctrl+' + (index + 1) + ')'}
      className={cn('nav-action', active === key && 'nav-active')}
      onClick={() => setView(key)}>
      <span className="relative">
        <Icon className="size-[19px]" aria-hidden="true" strokeWidth={key === active ? 2.2 : 1.8} />
        {key === 'vocab' && isReviewing && <span className="absolute -right-1 top-0 size-2 rounded-full bg-primary ring-2 ring-card" aria-label="自测进行中" />}
      </span>{name}
    </button>)}
  </nav>
}
