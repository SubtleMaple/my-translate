import { create } from 'zustand'
import type { CloudMetric, LearningFilter, LearningStage, VocabSortBy, VocabViewData, VocabViewMode } from '@shared/types'
import { useSettingsStore } from './settingsStore'
import { useReviewStore } from './reviewStore'
import { useUiStore } from './uiStore'

interface VocabState extends VocabViewData {
  loading: boolean
  error: string | null
  searchInput: string
  search: string
  sortBy: VocabSortBy
  expandedId: number | null
  selectedId: number | null
  listPage: number
  scrollOffset: number
  drafts: ReadonlyMap<number, string>
  viewMode: VocabViewMode
  cloudMetric: CloudMetric
  learningFilter: LearningFilter

  load: () => Promise<void>
  refresh: (silent?: boolean) => Promise<void>
  suspend: (scrollOffset?: number) => void
  editNote: (id: number, draft: string | null, expected?: string) => void
  setSearchInput: (v: string) => void
  setSortBy: (v: VocabSortBy) => Promise<void>
  setViewMode: (v: VocabViewMode) => Promise<void>
  setCloudMetric: (v: CloudMetric) => Promise<void>
  setLearningFilter: (v: LearningFilter) => Promise<void>
  showStage: (stage: LearningStage) => void
  selectEntry: (id: number | null) => void
  toggleExpand: (id: number) => void
  bindEvents: () => () => void
}

const emptyView: VocabViewData = {
  entries: [], evaluatedAt: 0, matchedCount: 0,
  stageCounts: { unseen: 0, fragile: 0, learning: 0, developing: 0, stable: 0 }
}
const firstPage = { listPage: 0, scrollOffset: 0 }

export const useVocabStore = create<VocabState>((set, get) => {
  let debounce: ReturnType<typeof setTimeout> | undefined
  let queryVersion = 0
  let lastQuery: { search: string; sortBy: VocabSortBy; learningFilter: LearningFilter } | undefined
  const preferenceVersion = { sortBy: 0, view: 0, cloudMetric: 0 }

  function invalidate() {
    clearTimeout(debounce)
    debounce = undefined
    return ++queryVersion
  }

  async function saveDisplay(field: 'view' | 'cloudMetric', change: () => Promise<void>) {
    const version = ++preferenceVersion[field]
    try {
      await change()
    } catch {
      if (version === preferenceVersion[field]) {
        set({ error: '已切换显示方式，但偏好保存失败。请重新选择。' })
      }
    }
  }

  return {
    ...emptyView, ...firstPage, drafts: new Map(),
    loading: false, error: null,
    searchInput: '', search: '', sortBy: 'time',
    expandedId: null, selectedId: null,
    viewMode: 'list', cloudMetric: 'weakness', learningFilter: 'all',

    async load() {
      const { sortBy, view, cloudMetric } = useSettingsStore.getState().settings.vocab
      set({ sortBy, viewMode: view, cloudMetric })
      await get().refresh()
    },

    async refresh(silent = false) {
      const version = invalidate()
      const { searchInput, sortBy, learningFilter } = get()
      const search = searchInput.trim()
      if (!silent) set({ loading: true, error: null })
      try {
        const result = await window.api.queryVocabView({ search, sortBy, learningFilter })
        if (version !== queryVersion) return
        lastQuery = { search, sortBy, learningFilter }
        const expanded = get().expandedId
        set({
          ...result,
          search, loading: false, error: null,
          expandedId: expanded && result.entries.some(entry => entry.id === expanded) ? expanded : null
        })
      } catch {
        if (version !== queryVersion) return
        const sameQuery = lastQuery?.search === search && lastQuery.sortBy === sortBy && lastQuery.learningFilter === learningFilter
        // Preserve a valid snapshot on refresh failure, but never attribute
        // results from the previous search to a different filter or order.
        if (!sameQuery) set({ ...emptyView, search, expandedId: null })
        set({ loading: false, error: '生词本加载失败，请重试。' })
      }
    },

    suspend(scrollOffset = 0) {
      invalidate()
      set({ loading: false, scrollOffset })
    },

    editNote(id, draft, expected) {
      const current = get().drafts
      // A delayed successful save must not discard a more recent edit
      // made after closing and reopening the same entry.
      if (expected !== undefined && current.get(id) !== expected) return
      const drafts = new Map(current)
      if (draft === null) drafts.delete(id)
      else drafts.set(id, draft)
      set({ drafts })
    },

    setSearchInput(searchInput) {
      // Invalidate immediately, including replies arriving in the debounce window.
      invalidate()
      set({ ...firstPage, searchInput, loading: true, error: null, expandedId: null })
      debounce = setTimeout(() => void get().refresh(), searchInput.trim() ? 300 : 0)
    },

    async setSortBy(sortBy) {
      const version = ++preferenceVersion.sortBy
      set({ ...firstPage, sortBy, expandedId: null })
      const refresh = get().refresh()
      try {
        await useSettingsStore.getState().setVocabSortBy(sortBy)
      } catch {
        await refresh
        if (version === preferenceVersion.sortBy && !get().error) set({ error: '当前排序已应用，但偏好保存失败。请重新选择。' })
      }
      await refresh
    },

    setViewMode(viewMode) {
      if (viewMode !== get().viewMode) set({ ...firstPage, viewMode, expandedId: null, error: null })
      return saveDisplay('view', () => useSettingsStore.getState().setVocabDisplay({ view: viewMode }))
    },

    setCloudMetric(cloudMetric) {
      set({ cloudMetric, error: null })
      return saveDisplay('cloudMetric', () => useSettingsStore.getState().setVocabDisplay({ cloudMetric }))
    },

    setLearningFilter(learningFilter) {
      set({ ...firstPage, learningFilter, entries: [], expandedId: null })
      return get().refresh()
    },

    // The overview counts the whole collection. An unrelated previous search
    // must not narrow this drill-down or replace its results after navigation.
    showStage(stage) {
      invalidate()
      set({
        ...emptyView, ...firstPage,
        loading: true, error: null, learningFilter: stage,
        searchInput: '', search: '', selectedId: null, expandedId: null
      })
    },

    toggleExpand(id) {
      set(s => ({ expandedId: s.expandedId === id ? null : id }))
    },
    selectEntry: selectedId => set({ selectedId }),

    bindEvents() {
      const refreshVisible = () => {
        if (useUiStore.getState().view === 'vocab' && !useReviewStore.getState().visible) void get().refresh(true)
      }
      const offVocab = window.api.onVocabChanged(refreshVisible)
      const offReview = window.api.onReviewChanged(refreshVisible)
      return () => { offVocab(); offReview(); invalidate() }
    }
  }
})
