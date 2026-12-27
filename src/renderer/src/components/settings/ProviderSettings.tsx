import { useState } from 'react'
import { CheckCircle2, Eye, EyeOff, Loader2, PlugZap, ShieldCheck, Undo2 } from 'lucide-react'
import { DEFAULT_SETTINGS, type ApiType, type LlmProviderConfig, type TestConnectionResult } from '@shared/types'
import { sameProviderAddress } from '@shared/settingsView'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSettingsStore } from '@/stores/settingsStore'
import { cn } from '@/lib/utils'

type ProviderDraft = Partial<LlmProviderConfig>
const providers = [['openai', 'OpenAI 兼容'], ['anthropic', 'Anthropic']] as const

export function ProviderSettings() {
  const { settings: { llm }, applyProvider, providerPending: pending, providerResult, clearProviderResult } = useSettingsStore()
  const [drafts, setDrafts] = useState<Record<ApiType, ProviderDraft>>({ openai: {}, anthropic: {} })
  const [visible, setVisible] = useState(false)
  const [validation, setValidation] = useState<TestConnectionResult | null>(null)
  const result = validation ?? providerResult
  const { type } = llm
  const saved = llm[type]
  const draft = drafts[type]
  const current = { ...saved, ...draft }
  const placeholder = DEFAULT_SETTINGS.llm[type]
  const mobile = window.api.platform === 'android'
  const changingAddress = saved.hasApiKey && !sameProviderAddress(saved.baseURL, current.baseURL.trim())
  const removing = saved.hasApiKey && draft.apiKey === ''
  const busy = Boolean(pending)

  const edit = (patch: ProviderDraft) => {
    setDrafts(prev => ({ ...prev, [type]: { ...prev[type], ...patch } }))
    setValidation(null)
    clearProviderResult()
  }

  async function switchProvider(next: ApiType) {
    if (next === type || busy) return
    setValidation(null)
    setVisible(false)
    await applyProvider({ type: next }, 'switch')
  }

  async function save(test = false) {
    if (busy) return
    const baseURL = current.baseURL.trim()
    const model = current.model.trim()
    const apiKey = removing ? '' : draft.apiKey?.trim() || undefined
    setValidation(null)
    if (changingAddress && apiKey === undefined) {
      setValidation({ ok: false, message: '更换服务地址时，请重新输入密钥或移除已存密钥。' })
      return
    }
    if (test && (!model || !baseURL || !(apiKey ?? saved.hasApiKey))) {
      setValidation({ ok: false, message: '请先补全模型名称、服务地址和密钥。' })
      return
    }
    if (mobile && baseURL && !/^https:\/\//i.test(baseURL)) {
      setValidation({ ok: false, message: '手机版请填写 HTTPS 地址。' })
      return
    }
    setVisible(false)
    const config = { baseURL, model, thinking: current.thinking, ...(apiKey === undefined ? {} : { apiKey }) }
    if (await applyProvider({ type, [type]: config }, test ? 'test' : 'save')) {
      setDrafts(prev => ({ ...prev, [type]: {} }))
    }
  }

  return <section className="sheet space-y-4 p-4 sm:p-5" aria-labelledby="model-settings">
    <div className="flex items-center justify-between gap-2">
      <h2 id="model-settings" className="section-title">翻译模型</h2>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {saved.hasApiKey ? <><ShieldCheck className="size-4 text-primary" />已存密钥</> : '未设置密钥'}
      </span>
    </div>
    <div className="segment" role="group" aria-label="API 类型">
      {providers.map(([key, name]) => <button key={key} disabled={busy} aria-pressed={type === key} onClick={() => void switchProvider(key)}>{name}</button>)}
    </div>
    <form className="space-y-3.5" onSubmit={e => { e.preventDefault(); void save() }}>
      <fieldset className="min-w-0 space-y-3.5" disabled={busy}>
        <div className="space-y-1.5">
          <Label htmlFor="base-url">服务地址 <span className="text-xs font-normal text-muted-foreground">Base URL</span></Label>
          <Input id="base-url" spellCheck={false} autoComplete="off" value={current.baseURL} placeholder={placeholder.baseURL} onChange={e => edit({ baseURL: e.target.value })} />
          <p className="caption">{/^http:\/\//i.test(current.baseURL.trim()) ? 'HTTP 会明文传输密钥和内容。建议使用 HTTPS。' : '填到 /v1 等基础路径，应用会补上接口名称。'}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="model">模型名称</Label>
          <Input id="model" spellCheck={false} autoComplete="off" value={current.model} placeholder={placeholder.model} onChange={e => edit({ model: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="api-key">API Key</Label>
            {saved.hasApiKey && <button type="button" className="flex items-center gap-1 text-xs text-primary" onClick={() => {
              edit({ apiKey: draft.apiKey === undefined ? '' : undefined })
              setVisible(false)
            }}>{draft.apiKey === undefined ? '移除密钥' : <><Undo2 className="size-3" />保留已存密钥</>}</button>}
          </div>
          <div className="relative">
            <Input id="api-key" autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} type={visible ? 'text' : 'password'}
              className="pr-10" value={draft.apiKey ?? ''}
              placeholder={removing ? '保存后移除密钥' : changingAddress ? '地址变更，请重新填写' : saved.hasApiKey ? '已保存，留空保留' : '粘贴服务商提供的密钥'}
              onPaste={() => setVisible(false)}
              onChange={e => {
                const apiKey = e.target.value.trim() ? e.target.value : undefined
                if (!apiKey) setVisible(false)
                edit({ apiKey })
              }} />
            {!!draft.apiKey && <button type="button" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground"
              aria-label={visible ? '隐藏新密钥' : '查看新密钥'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>}
          </div>
          {removing && <p role="status" className="caption text-destructive">保存后将移除当前服务的密钥。</p>}
        </div>
        <div className="relative flex items-center justify-between gap-4 [&>input[aria-hidden=true]]:hidden">
          <div><Label htmlFor="thinking">关闭思考模式</Label><p className="caption">关闭后请求模型直接回答，需服务商支持。</p></div>
          <Switch id="thinking" checked={current.thinking === 'off'} onCheckedChange={value => edit({ thinking: value ? 'off' : 'auto' })} />
        </div>
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="submit" size="sm">{pending === 'save' && <Loader2 className="animate-spin" />}保存设置</Button>
          <Button type="button" size="sm" variant="outline" aria-busy={pending === 'test'} onClick={() => void save(true)}>
            {pending === 'test' ? <><Loader2 className="animate-spin" />正在测试</> : <><PlugZap />测试连接</>}
          </Button>
        </div>
      </fieldset>
      {result && <p role={result.ok ? 'status' : 'alert'} className={cn('flex items-center gap-2 break-words text-sm', result.ok ? 'text-primary' : 'text-destructive')}>
        {result.ok && <CheckCircle2 className="size-4 shrink-0" />}{result.message}
      </p>}
      <p className="caption">切换接口立即生效。测试会先保存当前配置，再向服务商发出一次请求，可能产生费用。</p>
    </form>
  </section>
}
