import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** A permission or I/O error must never be interpreted as a first launch. */
export function readOptionalFile(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** A single same-directory rename publishes the fully written snapshot. */
export function replaceFile(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, path)
  } catch (error) {
    try { unlinkSync(temp) } catch { /* Leave the original error intact. */ }
    throw error
  }
}

type FailureListener = (message: string) => void
let reportFailure: FailureListener = message => console.error('[storage]', message)

export function setStorageFailureListener(listener: FailureListener): void {
  reportFailure = listener
}

/** Coalesce edits, cap the wait under continuous input, retry a failed snapshot.
 * The timer notifies once per incident. Explicit flushes can instead reject
 * their caller so a checkpoint or a normal quit cannot report false success.
 */
export function deferredSave(delay: number, write: () => void, message: string) {
  let timer: NodeJS.Timeout | undefined
  let dirty = false
  let notified = false

  function schedule(wait: number): void {
    if (timer) return
    timer = setTimeout(() => flush(false, false), wait)
    timer.unref()
  }

  function markDirty(): void {
    dirty = true
    schedule(delay)
  }

  function clear(): void {
    clearTimeout(timer)
    timer = undefined
    dirty = false
    notified = false
  }

  function flush(force = false, strict = true): void {
    if (!force && !dirty) return
    clearTimeout(timer)
    timer = undefined
    try {
      write()
      clear()
    } catch {
      dirty = true
      schedule(5_000)
      if (strict) throw Error(message)
      if (!notified) {
        notified = true
        reportFailure(message)
      }
    }
  }
  return { markDirty, flush, clear }
}
