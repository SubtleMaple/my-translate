import { deferredSave, replaceFile } from '../storage'
import { dbPath, getDb } from './database'

let pendingRemoved = false
const snapshot = deferredSave(
  800,
  () => {
    replaceFile(dbPath(), getDb().export())
    pendingRemoved = false
  },
  '词库尚未保存。请检查磁盘空间和写入权限，保持应用打开以便重试。'
)

export const markDirty = snapshot.markDirty

/** 上次磁盘快照仍可能包含这些待生成词。更换模型前必须先持久化其完成、删除或暂停。 */
export function notePendingRemoval(): void {
  pendingRemoved = true
}

export function flushPendingRemovals(): void {
  if (pendingRemoved) snapshot.flush(false, true)
}

/** New/migrated DBs use force. Corpus checkpoints and normal quit use reportFailure. */
export function flushDatabase(force = false, reportFailure = false): void {
  snapshot.flush(force, reportFailure)
}
