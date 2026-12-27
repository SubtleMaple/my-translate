import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { reading } from '../src/main/application/reading'
import { setFetchImpl } from '../src/main/llm/client'
import { updateSettings } from '../src/main/settings'
import { useSettingsStore } from '../src/renderer/src/stores/settingsStore'
import { DEFAULT_SETTINGS } from '../src/shared/types'
import { settingsView } from '../src/shared/settingsView'

const store = useSettingsStore.getState
const profile = { type: 'openai' as const, openai: { baseURL: 'https://mock.invalid/v1', model: 'mock', apiKey: 'synthetic-value' } }
const saved = settingsView({
  ...DEFAULT_SETTINGS,
  llm: { ...DEFAULT_SETTINGS.llm, openai: { ...DEFAULT_SETTINGS.llm.openai, ...profile.openai } }
})

test('连接测试在保存提交前即上锁，失败分清保存状态，凭据不进入界面状态', async () => {
  let writes = 0, tests = 0
  let allow!: () => void
  const waiting = new Promise<void>(resolve => { allow = resolve })
  const api = {
    async setSettings() {
      writes++
      await waiting
      return saved
    },
    async testConnection() {
      tests++
      throw Error('本地连接中断')
    }
  }
  Object.assign(globalThis, { window: { api } })
  const first = store().applyProvider(profile, 'test')
  assert.equal(store().providerPending, 'test')
  assert.equal(await store().applyProvider(profile, 'test'), false)
  assert.equal(await store().applyProvider({ type: 'anthropic' }, 'switch'), false)
  assert.equal(writes, 1)
  assert.equal(tests, 0)
  assert.ok(!JSON.stringify(store()).includes(profile.openai.apiKey))
  allow()
  assert.equal(await first, true)
  assert.equal(tests, 1)
  assert.equal(store().providerPending, null)
  assert.deepEqual(store().providerResult, { ok: false, message: '本地连接中断' })
  assert.equal(store().settings.llm.openai.hasApiKey, true)
  assert.ok(!JSON.stringify(store()).includes(profile.openai.apiKey))
  api.setSettings = async () => { throw Error('保存失败') }
  assert.equal(await store().applyProvider(profile, 'test'), false)
  assert.equal(tests, 1)
  assert.deepEqual(store().providerResult, { ok: false, message: '保存失败' })
  assert.equal(store().providerPending, null)
  store().clearProviderResult()
  assert.equal(store().providerResult, null)
})

test('宿主复用同一配置在途测试，切换后拒绝误用旧结果，完成后可主动重试', async () => {
  process.env.MY_TRANSLATE_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'my-translate-check-provider-'))
  updateSettings({ llm: profile })
  let calls = 0
  let respond!: () => void
  const waiting = new Promise<void>(resolve => { respond = resolve })
  setFetchImpl(async () => {
    calls++
    await waiting
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Hi' } }] })
  })
  const host = reading({ emit() {}, exportVocab: async () => { throw Error('Unexpected export') } })
  const first = host.testConnection()
  const second = host.testConnection()
  updateSettings({ llm: { openai: { model: 'other' } } })
  const changed = await host.testConnection()
  assert.equal(changed.ok, false)
  assert.match(changed.message, /仍在进行/)
  respond()
  for (const result of await Promise.all([first, second])) {
    assert.equal(result.ok, false)
    assert.match(result.message, /已失效/)
  }
  assert.equal(calls, 1)
  assert.equal((await host.testConnection()).ok, true)
  assert.equal(calls, 2)
})
