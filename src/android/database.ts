import initSqlJs, { type Database } from 'sql.js'

import { openVocabulary } from '../shared/databaseSchema'
import { IPC } from '../shared/ipc'
import { decodeBytes, encodeBytes, readStored, writeStored } from './native'

let db: Database | undefined
let dirty = false
let pendingRemoved = false
let warned = false
let retryCount = 0
let timer: ReturnType<typeof setTimeout> | undefined

export async function initDatabase(wasmBinary?: Uint8Array): Promise<void> {
  clearTimeout(timer)
  db?.close()
  db = undefined
  dirty = false
  pendingRemoved = false
  warned = false
  retryCount = 0
  const sql = await initSqlJs({ locateFile: () => '/service/sql-wasm.wasm', ...(wasmBinary ? { wasmBinary } : {}) })
  const stored = readStored('database')
  const opened = openVocabulary(sql, stored === null ? null : decodeBytes(stored))
  try {
    if (opened.needFlush) writeStored('database', encodeBytes(opened.db.export()))
    db = opened.db
  } catch (error) {
    opened.db.close()
    throw error
  }
}

export function getDb(): Database {
  if (!db) throw Error('数据库尚未初始化')
  return db
}

export function markDirty(): void {
  dirty = true
  retryCount = 0
  schedule(0)
}

/** 仅当磁盘可能仍有旧的待生成词时，才要求在更换模型前完成词库保存。 */
export function notePendingRemoval(): void {
  pendingRemoved = true
}

export function flushPendingRemovals(): void {
  if (pendingRemoved) flushDatabase()
}

function schedule(delay: number) {
  clearTimeout(timer)
  timer = setTimeout(() => {
    try { flushDatabase() }
    catch { /* 同步路径已报告，仍允许下一次 RPC/生命周期操作再次保存。 */ }
  }, delay)
}

export function flushDatabase(force = false): void {
  clearTimeout(timer)
  if (!dirty && !force) return
  dirty = true
  try {
    writeStored('database', encodeBytes(getDb().export()))
  } catch (error) {
    if (!warned) {
      warned = true
      AndroidHost.post(JSON.stringify({
        event: 'storage:error', value: '更改尚未写入手机，请检查剩余空间。请保持应用打开，暂勿重复提交。'
      }))
    }
    if (retryCount < 3) schedule(1000 * 2 ** retryCount++)
    throw error
  }
  dirty = false
  pendingRemoved = false
  retryCount = 0
  if (warned) {
    warned = false
    AndroidHost.post(JSON.stringify({ event: 'storage:restored' }))
    // 失败期间尚未发出的变更通知现在可以安全补发。
    AndroidHost.post(JSON.stringify({ event: IPC.VocabChanged }))
    AndroidHost.post(JSON.stringify({ event: IPC.ReviewChanged }))
  }
}
