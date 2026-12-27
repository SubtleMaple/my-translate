import { getDb } from '../db/database'
import { flushDatabase, flushPendingRemovals } from '../db/persist'
import {
  completePendingDetail,
  isPending,
  markDetailStarted,
  pausePendingDetails,
  pendingDetail,
  recoverPendingDetails,
  resetVocabToPending,
  type VocabDetailPatch
} from '../db/vocabRepo'
import { LlmError } from '../llm/client'
import { generateWordDetail } from '../llm/wordDetail'
import { modelSession } from './modelSession'

const RATE_LIMIT_DELAYS = [2000, 4000]
const BETWEEN_WORDS_MS = 300
const UNSAVED_DETAIL = '无法保存详情请求进度，已暂停发送。请检查存储空间和写入权限，恢复后手动重试。'
export const PAUSED_DETAIL = {
  status: 'failed', failReason: '模型配置已变更，详情已暂停。请使用当前配置手动重新生成。'
} as const

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise(resolve => {
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

interface DetailQueueOptions {
  generate?: typeof generateWordDetail
  wait?: typeof delay
  report?: (message: string) => void
}

interface DetailTask {
  db: ReturnType<typeof getDb>
  revision: string
}

/**
 * 任务绑定所属词库和授权时的模型版本。运行时按 ID 读取语境，同一 ID 不会重复在途。
 * 模型错误、数据库操作和平台通知分开处理，后两者失败不能导致重新调用模型或覆盖成功结果。
 */
export function createDetailQueue({
  generate = generateWordDetail,
  wait = delay,
  report = message => console.error('[vocabulary]', message)
}: DetailQueueOptions = {}) {
  const waiting = new Map<number, DetailTask>()
  let active: { id: number; db: DetailTask['db']; controller: AbortController } | undefined
  let worker: Promise<void> | undefined
  let onChange: (() => void) | undefined

  function setVocabChangedListener(callback: () => void): void {
    onChange = callback
  }

  function notify(): void {
    const failed = () => report('词条已更新，保存或通知未完成，请保持应用打开并重试保存。')
    try { void Promise.resolve(onChange?.()).catch(failed) }
    catch { failed() }
  }

  function beginRequest(id: number): boolean {
    try {
      if (!markDetailStarted(id)) return false
    } catch {
      // 单行 SQL 异常只影响这个词。失败状态也写不进去时保留原记录。
      if (completePendingDetail(id, { status: 'failed', failReason: UNSAVED_DETAIL })) notify()
      report(UNSAVED_DETAIL)
      return false
    }
    try {
      // 先保存再联网。崩溃发生在这两步之间时，宁可提示用户确认，也不自动重复付费。
      flushDatabase(false, true)
      return true
    } catch {
      // 整库快照不可写时停止本轮，避免为每一个排队词反复尝试写入。
      waiting.clear()
      report(UNSAVED_DETAIL)
      if (pausePendingDetails(UNSAVED_DETAIL)) notify()
      return false
    }
  }

  async function processOne(id: number, { db, revision }: DetailTask, signal: AbortSignal): Promise<boolean> {
    const current = () => !signal.aborted && db === getDb()
    if (!current()) return false
    const entry = pendingDetail(id)
    if (!entry) return false
    const source = entry.sources.find(item =>
      item.selection && item.context === entry.context && item.word.toLowerCase() === entry.word.toLowerCase())
    const selection = source?.selection ? { text: source.original, ...source.selection } : undefined
    let patch: VocabDetailPatch

    for (let attempt = 0; ; attempt++) {
      const session = modelSession()
      if (session.revision !== revision) {
        patch = PAUSED_DETAIL
        break
      }
      // 429 是同一任务内的有限重试，共用一次已保存的请求标记。
      if (attempt === 0 && !beginRequest(id)) return false
      try {
        const generated = await generate(entry.word, entry.context, session.settings, signal, selection)
        patch = { ...generated, status: 'ready' }
        break
      } catch (error) {
        if (!current() || !isPending(id)) return true
        const retry = error instanceof LlmError && error.status === 429 && attempt < RATE_LIMIT_DELAYS.length
        if (!retry) {
          patch = { status: 'failed', failReason: error instanceof LlmError ? error.message : '详情生成失败，请重试。' }
          break
        }
      }

      await wait(RATE_LIMIT_DELAYS[attempt], signal)
      if (!current() || !isPending(id)) return true
    }
    if (current() && completePendingDetail(id, patch)) notify()
    return true
  }

  async function drain(): Promise<void> {
    for (const [id, task] of waiting) {
      waiting.delete(id)
      active = { id, db: task.db, controller: new AbortController() }
      let attempted = false
      try {
        attempted = await processOne(id, task, active.controller.signal)
      } catch {
        // 本地读写失败时不进入模型重试分支，也不能阻塞队列中的下一词。
        report('无法读取或写入词条，已保留原记录。请检查本地词库。')
      } finally {
        active = undefined
      }
      if (attempted) await wait(BETWEEN_WORDS_MS)
    }
  }

  function start(): void {
    if (worker || !waiting.size) return
    worker = Promise.resolve().then(drain).finally(() => {
      worker = undefined
      // 完成回调前可能又有入队操作。
      start()
    })
  }

  function inProgress(id: number): boolean {
    return active?.id === id && active.db === getDb() && !active.controller.signal.aborted
  }

  function enqueueDetail(id: number, revision = modelSession().revision): void {
    const db = getDb()
    if (inProgress(id) || waiting.get(id)?.db === db) return
    waiting.set(id, { db, revision })
    start()
  }

  function enqueueAllPending(): void {
    const revision = modelSession().revision
    const current = active && inProgress(active.id) ? active.id : undefined
    const { waiting: ids, interrupted } = recoverPendingDetails(current)
    for (const id of ids) enqueueDetail(id, revision)
    if (interrupted) notify()
  }

  function cancelDetail(id: number): void {
    waiting.delete(id)
    if (active?.id === id) active.controller.abort()
  }

  function regenerateDetail(id: number): void {
    if (inProgress(id) || (waiting.get(id)?.db === getDb() && isPending(id)) || !resetVocabToPending(id)) return
    waiting.delete(id)
    enqueueDetail(id)
    notify()
  }

  /** 新配置必须在旧任务退出自动恢复列表并成功落盘之后发布。保存失败时允许重试。 */
  function pauseForModelChange(): void {
    const paused = pausePendingDetails(PAUSED_DETAIL.failReason)
    waiting.clear()
    active?.controller.abort()
    try { flushPendingRemovals() }
    finally { if (paused) notify() }
  }

  async function whenIdle(): Promise<void> {
    while (worker) await worker
  }

  return { enqueueDetail, enqueueAllPending, regenerateDetail, cancelDetail, pauseForModelChange, setVocabChangedListener, whenIdle }
}

export const {
  enqueueDetail, enqueueAllPending, regenerateDetail, cancelDetail, pauseForModelChange, setVocabChangedListener
} = createDetailQueue()
