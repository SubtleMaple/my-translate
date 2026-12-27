import { lazy, Suspense, useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { ThemeSync } from '@/components/ThemeSync'
import { Navigation } from '@/components/Navigation'
import { PageBoundary } from '@/components/PageBoundary'
import { TitleBar } from '@/components/TitleBar'
import { SettingsView } from '@/components/settings/SettingsView'
import { TranslateView } from '@/components/translate/TranslateView'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/stores/settingsStore'
import { useTranslateStore } from '@/stores/translateStore'
import { useUiStore, type AppView } from '@/stores/uiStore'
import { useVocabStore } from '@/stores/vocabStore'

// 让翻译和设置先可用。词典排版、词云和学习图表在首次打开相应页面时加载。
const views = {
  translate: TranslateView,
  lookup: lazy(() => import('@/components/lookup/LookupView').then(m => ({ default: m.LookupView }))),
  vocab: lazy(() => import('@/components/vocab/VocabView').then(m => ({ default: m.VocabView }))),
  study: lazy(() => import('@/components/study/StudyView').then(m => ({ default: m.StudyView }))),
  settings: SettingsView
} satisfies Record<AppView, React.ComponentType>

function Loading() {
  return <Loader2 className="mx-auto my-4 size-5 animate-spin text-primary" role="status" aria-label="正在加载" />
}

function useApplication() {
  useEffect(() => {
    const prefs = useSettingsStore.getState()
    void prefs.load()
    const offPin = window.api.onAlwaysOnTopChanged(prefs.syncAlwaysOnTop)
    const offTranslation = useTranslateStore.getState().bindEvents()
    const offVocab = useVocabStore.getState().bindEvents()
    return () => { offPin(); offTranslation(); offVocab() }
  }, [])
}

export default function App() {
  useApplication()
  const view = useUiStore(s => s.view)
  const loaded = useSettingsStore(s => s.loaded)
  const failed = useSettingsStore(s => s.loadError)
  const minimal = useSettingsStore(s => s.settings.ui.minimal)
  const active = minimal ? 'translate' : view
  const Page = views[active]
  useEffect(() => {
    if (minimal && view !== 'translate') useUiStore.getState().setView('translate')
  }, [minimal, view])

  return <div className="flex h-screen flex-col overflow-hidden">
    <ThemeSync />
    <TitleBar />
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <main key={active} data-view={active} className={cn('min-h-0 min-w-0 flex-1', minimal || active === 'vocab' ? 'overflow-hidden' : 'overflow-y-auto')}>
        {loaded ? <PageBoundary><Suspense fallback={<Loading />}><Page /></Suspense></PageBoundary> :
          <div className="flex h-full items-center justify-center gap-2 text-sm" role="status">
            {failed ? <>无法读取设置<Button size="sm" onClick={() => void useSettingsStore.getState().load()}>重试</Button></> :
              <Loading />}
          </div>}
      </main>
      {loaded && !minimal && <Navigation active={active} />}
    </div>
    <Toaster />
  </div>
}
