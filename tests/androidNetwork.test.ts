import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeFetch, receiveNetwork } from '../src/android/network'
import { setFetchImpl, testConnection } from '../src/main/llm/client'
import { DEFAULT_SETTINGS } from '../src/shared/types'

function setup() {
  const ids: string[] = []
  const cancelled: string[] = []
  globalThis.AndroidHost = {
    read: () => '', write: () => '', sha256: () => '', post: () => {}, exportFile: () => {},
    request(raw) { ids.push(JSON.parse(raw).id) },
    cancel(id) { cancelled.push(id) }
  }
  return { ids, cancelled }
}

test('Android 读流取消和主动中止都只取消一次，已排队的尾包无效', async () => {
  for (const useSignal of [true, false]) {
    const { ids, cancelled } = setup()
    const controller = new AbortController()
    const pending = nativeFetch('https://test.invalid', { signal: controller.signal })
    const id = ids[0]
    receiveNetwork({ id, type: 'headers', status: 200 })
    const reader = (await pending).body!.getReader()
    const waiting = reader.read()
    if (useSignal) {
      controller.abort()
      await assert.rejects(waiting, { name: 'AbortError' })
    } else {
      await reader.cancel()
      assert.equal((await waiting).done, true)
    }
    controller.abort()
    receiveNetwork({ id, type: 'chunk', data: 'bad base64!!' })
    receiveNetwork({ id, type: 'end' })
    assert.deepEqual(cancelled, [id])
  }
})

test('Android 响应无正文和错误状态不创建非法 Response，异常分包会终止请求', async () => {
  for (const status of [204, 205, 304, 401, 503]) {
    const { ids } = setup()
    const pending = nativeFetch('https://test.invalid')
    receiveNetwork({ id: ids[0], type: 'headers', status })
    const res = await pending
    assert.equal(res.body, null)
    assert.equal(res.status, status)
  }
  const { ids, cancelled } = setup()
  const early = nativeFetch('https://test.invalid')
  receiveNetwork({ id: ids[0], type: 'end' })
  await assert.rejects(early, /格式/)
  const broken = nativeFetch('https://test.invalid')
  receiveNetwork({ id: ids[1], type: 'headers', status: 200 })
  receiveNetwork({ id: ids[1], type: 'chunk', data: 'bad base64!!' })
  await assert.rejects((await broken).text(), /格式/)
  assert.deepEqual(cancelled, ids)
})

test('Android 服务仅对外提供固定网络提示，阻止原始异常出现在设置页', async () => {
  const { ids } = setup()
  const settings = structuredClone(DEFAULT_SETTINGS.llm)
  settings.openai.apiKey = 'synthetic-only'
  setFetchImpl(nativeFetch)
  for (const message of ['模型地址必须使用 HTTPS', '接口发生重定向，请直接填写最终 HTTPS 地址', '内部详情 synthetic-only']) {
    const result = testConnection(settings)
    receiveNetwork({ id: ids.at(-1)!, type: 'error', message })
    const value = await result
    assert.equal(value.ok, false)
    if (message.includes('HTTPS')) assert.equal(value.message, message)
    assert.ok(!value.message.includes(settings.openai.apiKey))
  }
})
