import { create } from 'zustand'
import type {
  CorpusMode, CorpusWord, RecommendationPage, RecommendationPreference, RecommendationRequest, SettingsViewData
} from '@shared/types'
import { errorMessage } from '@/lib/message'
import { useSettingsStore } from './settingsStore'

type FileReader = (signal: AbortSignal) => Promise<CorpusWord[]>

interface RecommendationStore {
  page: RecommendationPage | null
  busy: boolean
  generating: boolean
  error: string
  load: (request?: RecommendationRequest) => Promise<void>
  cancel: () => void
  feedback: (id: string, kind: 'known' | 'skip') => Promise<void>
  undo: (word: string) => Promise<void>
  preference: (patch: RecommendationPreference) => Promise<void>

  importing: boolean
  readingFile: boolean
  importError: string
  importFile: (read: FileReader) => Promise<void>
  cancelImport: () => void
  setMode: (mode: CorpusMode) => Promise<void>
  removeCorpusWords: (words: string[]) => Promise<void>
  removeCorpusWord: (word: string) => Promise<void>

  reviewing: boolean
  pausing: boolean
  reviewError: string
  reviewCorpusWords: (words: string[]) => Promise<void>
  continueReview: () => Promise<void>
  pauseReview: () => Promise<void>
  discardReview: () => Promise<void>
}

const message = (error: unknown) => errorMessage(error, '推荐暂不可用，请重试')
const CHANGED = '模型设置已更改，精筛已暂停。确认使用当前模型后，可从已保存的进度继续。'

type ModelView = SettingsViewData['llm']
type ModelBinding = { revision?: string; settings: ModelView }
const activeSettings = () => useSettingsStore.getState().settings.llm

// API keys never enter model views. The service compares the opaque revision
// immediately before every request, including a replacement of an existing key.
function settingsMatch(start: ModelView) {
  const current = activeSettings()
  const model = start[start.type]
  const next = current[current.type]
  return start.type === current.type && model.baseURL === next.baseURL && model.model === next.model &&
    model.thinking === next.thinking && model.hasApiKey === next.hasApiKey
}

export const useRecommendationStore = create<RecommendationStore>((set, get) => {
  // The page is shared by queue reads, explicit commands and checkpointed AI
  // work. A stale snapshot must not restore a consumed card or deleted word.
  let revision = 0
  let foreground: { revision: number } | null = null
  let reading: AbortController | null = null
  let review: { id: string } | null = null

  function accept(page: RecommendationPage, error = '') {
    const previous = get().page?.corpusProgress
    const next = page.corpusProgress
    // A concurrent local command may have captured the queue before a paid
    // batch was checkpointed. A job never rewinds under the same ID.
    if (previous && next?.id === previous.id && next.done < previous.done) {
      page = { ...page, corpusProgress: previous }
    }
    set({ page, error, ...(previous?.id !== next?.id && { reviewError: '' }) })
  }

  async function readLocal() {
    const ticket = ++revision
    const previousError = get().error
    try {
      const page = await window.api.getRecommendations({ allowGenerate: false })
      // Do not clear an action failure reported after this read began.
      if (ticket === revision) accept(page, get().error === previousError ? '' : get().error)
    } catch (error) {
      if (ticket === revision) set({ error: message(error) })
    }
  }

  // A write may fail, so its start must not invalidate a pending queue read.
  // On success supersede older reads, or reconcile a newer overlapping one.
  async function commitPage(start: number, page: RecommendationPage) {
    if (start !== revision) return readLocal()
    revision++
    accept(page)
  }

  // Only model generation is cancellable. Let an accepted local write finish
  // across navigation, then reconcile any overlapping vocabulary notification.
  async function command(operation: () => Promise<RecommendationPage>, generating = false) {
    if (foreground !== null || get().importing) return
    const ticket = { revision }
    foreground = ticket
    set({ busy: true, generating, error: '' })
    try {
      const page = await operation()
      if (foreground !== ticket) return
      await commitPage(ticket.revision, page)
      return page
    } catch (error) {
      if (foreground === ticket) set({ error: message(error) })
    } finally {
      if (foreground === ticket) {
        foreground = null
        set({ busy: false, generating: false })
      }
    }
  }

  function bindModel(): ModelBinding {
    return { revision: get().page?.modelRevision, settings: activeSettings() }
  }

  async function runReviewIfCurrent(page: RecommendationPage | undefined, binding: ModelBinding) {
    const id = page?.corpusProgress?.id
    const progress = get().page?.corpusProgress
    if (!id || progress?.id !== id || review || get().pausing) return

    // A new run of the same job has a different identity. An old, aborted
    // call cannot start another paid batch or reset the new run's buttons.
    const run = { id }
    review = run
    set({ reviewing: true, reviewError: '' })
    let offset = progress.done
    let needsRefresh = true
    try {
      let modelRevision = binding.revision
      if (!modelRevision) {
        await readLocal()
        if (review !== run || get().page?.corpusProgress?.id !== id) return
        modelRevision = get().page?.modelRevision
        if (!modelRevision) {
          needsRefresh = false
          throw Error('无法确认当前模型设置，请刷新后再继续精筛。')
        }
      }
      while (review === run && get().page?.corpusProgress?.id === id) {
        if (!settingsMatch(binding.settings) || modelRevision !== get().page?.modelRevision) throw Error(CHANGED)
        const ticket = revision
        const page = await window.api.advanceCorpusReview(id, offset, modelRevision)
        if (review !== run || get().page?.corpusProgress?.id !== id) return
        const next = page.corpusProgress
        if (!next || next.id !== id) {
          if (ticket === revision && foreground === null) {
            // Invalidate an older local read. It cannot resurrect a task
            // that has finished.
            revision++
            accept(page)
            needsRefresh = false
          }
          break
        }
        if (next.done <= offset) throw Error('精筛进度未推进，请核对任务后再继续')
        offset = Math.max(next.done, get().page?.corpusProgress?.done ?? 0)
        // During a batch, preserve concurrent local changes to the queue.
        if (next.done === offset) set(state => ({ page: state.page && { ...state.page, corpusProgress: next } }))
        if (page.modelRevision !== modelRevision) throw Error(CHANGED)
      }
    } catch (error) {
      if (review === run && get().page?.corpusProgress?.id === id) set({ reviewError: message(error) })
    } finally {
      if (review === run && needsRefresh && get().page?.corpusProgress?.id === id) await readLocal()
      if (review === run) {
        review = null
        set({ reviewing: false })
      }
    }
  }

  return {
    page: null, busy: false, generating: false, error: '',
    importing: false, readingFile: false, importError: '',
    reviewing: false, pausing: false, reviewError: '',

    async load(request = {}) {
      // Lookup can consume cards while file extraction or a local write runs.
      // Returning to the panel must still refill from the current batch only.
      if (request.allowGenerate === false || request.action === 'next' || get().importing ||
        (foreground && !get().generating)) return readLocal()
      const binding = bindModel()
      await command(async () => {
        const ticket = foreground
        const cached = await window.api.getRecommendations({ allowGenerate: false })
        if (!ticket || ticket !== foreground || ticket.revision !== revision) return cached
        ticket.revision = ++revision
        accept(cached)
        const changed = !settingsMatch(binding.settings) || (binding.revision && binding.revision !== cached.modelRevision)
        if (changed && !(request.action === 'refresh' && cached.corpusCount && binding.revision)) {
          return { ...cached, message: '模型配置已变更，请确认后点击刷新。' }
        }
        // The service is the sole authority for first-run generation, empty
        // batches and offline corpus replenishment. Bind the second RPC to
        // the same model as the cache snapshot to cover the IPC boundary.
        const modelRevision = binding.revision ?? cached.modelRevision
        return window.api.getRecommendations(modelRevision ? { ...request, modelRevision } : request)
      }, true)
    },
    cancel() {
      if (!get().generating) return
      foreground = null
      set({ busy: false, generating: false })
      void window.api.abortRecommendations().catch(() => {})
    },
    async feedback(id, kind) { await command(() => window.api.recommendationFeedback(id, kind)) },
    async undo(word) { await command(() => window.api.undoRecommendationFeedback(word)) },
    async preference(patch) {
      await command(() => window.api.setRecommendationPreference(patch), Boolean(patch.coldLevel))
    },
    async setMode(mode) {
      set({ importError: '' })
      await command(() => window.api.setCorpusMode(mode))
    },
    async removeCorpusWords(words) { await command(() => window.api.removeCorpusWords(words)) },
    async removeCorpusWord(word) { await command(() => window.api.removeCorpusWord(word)) },

    async importFile(read) {
      if (get().importing || (get().busy && !get().generating)) return
      const mode = get().page?.corpusMode ?? 'local'
      if (mode === 'ai' && (get().page?.corpusProgress || get().reviewing)) return
      const binding = bindModel()
      get().cancel()
      const controller = new AbortController()
      reading = controller
      set({ importing: true, readingFile: true, importError: '', error: '' })
      let page: RecommendationPage | undefined
      try {
        const words = await read(controller.signal)
        if (controller.signal.aborted) return
        // From this point the service owns the write. It cannot be undone by
        // cancelling file extraction or switching views.
        reading = null
        set({ readingFile: false })
        const ticket = revision
        page = await window.api.importCorpus(words, mode)
        await commitPage(ticket, page)
      } catch (error) {
        if (!controller.signal.aborted) set({ importError: errorMessage(error, '无法导入文件，请重试') })
      } finally {
        if (!controller.signal.aborted) {
          reading = null
          set({ importing: false, readingFile: false })
        }
      }
      if (mode === 'ai') void runReviewIfCurrent(page, binding)
    },
    cancelImport() {
      if (!reading) return
      reading.abort()
      reading = null
      set({ importing: false, readingFile: false })
    },

    async reviewCorpusWords(words) {
      if (get().reviewing || get().pausing || get().page?.corpusProgress) return
      set({ reviewError: '' })
      const binding = bindModel()
      const page = await command(() => window.api.reviewCorpusWords(words))
      await runReviewIfCurrent(page, binding)
    },
    continueReview: () => runReviewIfCurrent(get().page ?? undefined, bindModel()),
    async pauseReview() {
      if (!review) return
      const { id } = review
      review = null
      set({ reviewing: false, pausing: true })
      try {
        await window.api.pauseCorpusReview(id)
        await readLocal()
      } catch (error) {
        set({ reviewError: message(error) })
      } finally {
        set({ pausing: false })
      }
    },
    async discardReview() {
      const progress = get().page?.corpusProgress
      if (!progress || get().reviewing || get().pausing) return
      const page = await command(() => window.api.discardCorpusReview(progress.id))
      if (page) set({ reviewError: '' })
    }
  }
})
