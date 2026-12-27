import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeBytes, encodeBytes } from '../src/android/native'

test('Android 旧 WebView 的分段编码逐字节兼容标准 Base64、非零偏移和全部填充边界', () => {
  const block = 3 * 16_384
  const data = new Uint8Array(1_048_601)
  for (let i = 0; i < data.length; i++) data[i] = (i * 223) & 255
  data.set([0xff, 0xfe], 3)
  data.set([0xfe, 0xff], 3 + block)
  for (const length of [0, 1, 2, 3, 256, block - 1, block, block + 1, block + 2, block * 2, data.length - 5]) {
    const bytes = data.subarray(3, 3 + length)
    Object.defineProperty(bytes, 'toBase64', { value: undefined })
    const expected = Buffer.from(bytes).toString('base64')
    assert.equal(encodeBytes(bytes), expected)
    assert.deepEqual(decodeBytes(expected), bytes)
  }
})

test('Android 新 WebView 优先用原生编码并保持视图范围，解码拒绝损坏数据', () => {
  const bytes = Uint8Array.of(77, 0, 255, 128, 159, 42).subarray(1, 5)
  let calls = 0
  Object.defineProperty(bytes, 'toBase64', {
    value(this: Uint8Array) {
      assert.equal(this, bytes)
      calls++
      return Buffer.from(this).toString('base64')
    }
  })
  assert.equal(encodeBytes(bytes), 'AP+Anw==')
  assert.equal(calls, 1)
  assert.deepEqual(decodeBytes('AP+Anw=='), bytes)
  for (const invalid of ['?', 'a', 'A===', 'broken!!', null]) assert.throws(() => decodeBytes(invalid as string))
})
