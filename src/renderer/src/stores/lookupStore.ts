import { create } from 'zustand'
import type { WordLookup } from '@shared/types'
import { errorMessage } from '@/lib/message'

interface LookupState {
  input: string
  result: WordLookup | null
  recommendationId: string | null
  requestId: string | null
  error: string
  saving: boolean
  setInput: (input: string) => void
  search: (recommendationId?: string) => Promise<void>
  cancel: () => void
  save: () => Promise<boolean>
}

export const useLookupStore = create<LookupState>((set, get) => ({
  input: '', result: null, recommendationId: null, requestId: null, error: '', saving: false,

  setInput(input) {
    get().cancel()
    set({ input, result: null, recommendationId: null, error: '', saving: false })
  },

  cancel() {
    const id = get().requestId
    if (!id) return
    set({ requestId: null })
    void window.api.abortLookup(id).catch(() => {})
  },

  async search(recommendationId) {
    const state = get()
    const input = state.input.trim()
    if (!input || state.requestId) return
    // Retries must use the exact card/sense. Editing the input explicitly
    // detaches it from the card, even if the user retypes the same spelling.
    const target = recommendationId ?? (state.result ? null : state.recommendationId)
    const id = crypto.randomUUID()
    set({ requestId: id, recommendationId: target, result: null, error: '', saving: false })
    try {
      const result = target
        ? await window.api.lookupRecommendation(id, target)
        : await window.api.lookupWord(id, input)
      if (get().requestId === id) set({ result, requestId: null })
    } catch (error) {
      if (get().requestId === id) set({ requestId: null, error: errorMessage(error, '查询失败，请重试') })
    }
  },

  async save() {
    const { result, saving } = get()
    if (!result || saving) return false
    set({ saving: true })
    try {
      await window.api.saveLookup(result.id)
      return get().result === result
    } catch (error) {
      if (get().result !== result) return false
      throw error
    } finally {
      if (get().result === result) set({ saving: false })
    }
  }
}))
