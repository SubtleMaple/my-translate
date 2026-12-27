/** Only the isolated Android service WebView receives this bridge. */
export interface NativeHost {
  read(name: string): string
  write(name: string, value: string): string
  sha256(value: string): string
  post(message: string): void
  request(message: string): void
  cancel(id: string): void
  exportFile(message: string): void
}
declare global { var AndroidHost: NativeHost }

export function readStored(name: string): string | null {
  const result = JSON.parse(AndroidHost.read(name))
  if (result.error) throw Error(result.error)
  return result.value
}
export function writeStored(name: string, value: string): void {
  const result = JSON.parse(AndroidHost.write(name, value))
  if (result.error) throw Error(result.error)
}

// 每段输入为 3 的倍数，只有末段可能带 Base64 填充。旧 WebView 可用标准 btoa。
const BLOCK_BYTES = 3 * 16_384
const UTF16 = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1 ? 'utf-16le' : 'utf-16be'

export function encodeBytes(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64
  if (typeof native === 'function') return native.call(bytes)

  // 将 0–255 扩展为同值 UTF-16 码元，避免展开整段字节作函数参数。
  // 不能直接使用 latin1 解码器，浏览器会把部分字节映射到 255 以上的字符。
  const units = new Uint16Array(Math.min(bytes.length, BLOCK_BYTES))
  const decoder = new TextDecoder(UTF16)
  let result = ''
  for (let offset = 0; offset < bytes.length; offset += BLOCK_BYTES) {
    const block = bytes.subarray(offset, offset + BLOCK_BYTES)
    units.set(block)
    result += btoa(decoder.decode(units.subarray(0, block.length)))
  }
  return result
}

export function decodeBytes(text: string): Uint8Array {
  if (typeof text !== 'string') throw Error('二进制数据格式无效')
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
