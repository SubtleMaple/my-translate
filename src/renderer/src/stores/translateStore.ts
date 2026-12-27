import { create } from 'zustand'
import { MAX_READING_LENGTH, type TranslateEvent, type VocabAddResult, type VocabSelection } from '@shared/types'
import { isConfigured } from '@shared/settingsView'
import { detectInjection } from '@shared/injection'
import { checkOutputForInjection } from '@shared/outputCheck'
import { selectionKey } from '@/lib/tokenize'
import { readingPages, type ReadingDocument } from '@/lib/readingPages'
import { selectedEntries, type PhraseRange } from '@/lib/selection'
import { useSettingsStore } from './settingsStore'

export type { PhraseRange } from '@/lib/selection'
export type TranslateStatus = 'idle' | 'example' | 'loading' | 'streaming' | 'done' | 'stopped' | 'error'

interface TranslateState {
  input: string
  reading: ReadingDocument
  revision: number
  status: TranslateStatus
  output: string
  error: string
  requestId: string | null
  outputWarning: boolean
  selectedWords: Set<number>
  phraseRanges: PhraseRange[]
  /** 同一原文中已收录的确切位置，与词库搜索无关。 */
  existedSelections: Set<string>
  marks: VocabSelection[]
  catalogStatus: 'loading' | 'ready' | 'error'
  adding: boolean
  addingRevision: number | null
  setInput: (value: string) => void
  showExample: () => void
  translate: () => Promise<void>
  stop: () => void
  clear: () => void
  toggleWord: (index: number) => void
  addPhraseRange: (range: PhraseRange) => void
  removeSelection: (entry: VocabSelection) => void
  clearSelection: () => void
  addToVocab: () => Promise<VocabAddResult | null>
  refreshCatalog: () => Promise<void>
  handleEvent: (e: TranslateEvent) => void
  bindEvents: () => () => void
}

let catalogRequest = 0
let catalogTimer: ReturnType<typeof setTimeout> | undefined
function invalidateMarks() {
  clearTimeout(catalogTimer)
  catalogRequest++
}
function abort(requestId: string | null): void {
  if (requestId) void window.api.abortTranslate(requestId).catch(() => { /* late events are ignored */ })
}

export const useTranslateStore = create<TranslateState>((set, get) => ({
  input: '', reading: readingPages(''), revision: 0, status: 'idle', output: '', error: '', requestId: null,
  outputWarning: false, selectedWords: new Set(), phraseRanges: [], existedSelections: new Set(),
  catalogStatus: 'ready', marks: [], adding: false, addingRevision: null,

  showExample: () => {
    if (get().input.trim()) return
    get().setInput('From the shore, we watched the last light fade behind the hills.')
    set({ status: 'example', output: '我们站在岸边，看着最后一缕阳光消失在群山背后。' })
  },
  setInput: (input) => {
    if (input === get().input) return
    const previous = get().requestId
    invalidateMarks()
    const check = Boolean(input.trim()) && input.length <= MAX_READING_LENGTH
    const reading = readingPages(check ? input : '')
    set((s) => ({ input, reading, revision: s.revision + 1, output: '', error: '', status: 'idle',
      requestId: null, outputWarning: false, selectedWords: new Set(), phraseRanges: [],
      marks: [], existedSelections: new Set(), catalogStatus: check ? 'loading' : 'ready' }))
    if (check) catalogTimer = setTimeout(() => void get().refreshCatalog(), 180)
    abort(previous)
  },
  translate: async () => {
    const { input, status } = get()
    const text = input.trim()
    if (!text || status === 'loading' || status === 'streaming') return
    set({ output: '', outputWarning: false, error: '', requestId: null })
    if (input.length > MAX_READING_LENGTH) {
      set({ status: 'error', error: '每次最多翻译 10 万个字符，请分段输入。' })
      return
    }
    const injection = detectInjection(text)
    if (injection.blocked) {
      set({ status: 'error', error: `检测到疑似提示词注入（${injection.matches.join('、')}），已拒绝翻译。英文内容会作为普通文本翻译。` })
      return
    }
    if (!isConfigured(useSettingsStore.getState().settings)) {
      set({ status: 'error', error: '请先在设置页配置大模型（API Key / Base URL / Model）' })
      return
    }
    const requestId = crypto.randomUUID()
    set({ status: 'loading', requestId })
    try {
      await window.api.translate(requestId, text)
    } catch {
      if (get().requestId === requestId) set({ status: 'error', requestId: null, error: '翻译请求未能发出，请重试。' })
    }
  },
  stop: () => {
    const requestId = get().requestId
    if (!requestId) return
    set({ status: 'stopped', requestId: null })
    abort(requestId)
  },
  clear: () => {
    invalidateMarks()
    const requestId = get().requestId
    set((s) => ({ input: '', reading: readingPages(''), revision: s.revision + 1, output: '', error: '', status: 'idle',
      requestId: null, outputWarning: false, selectedWords: new Set(), phraseRanges: [], existedSelections: new Set(), marks: [], catalogStatus: 'ready' }))
    abort(requestId)
  },
  toggleWord: (index) => {
    if (get().addingRevision === get().revision) return
    if (!get().reading.select(index)) return
    set((s) => {
      const next = new Set(s.selectedWords)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return { selectedWords: next }
    })
  },
  addPhraseRange: (range) => {
    if (get().addingRevision === get().revision) return
    if (!get().reading.select(range.start, range.end)) return
    if (range.start === range.end) {
      get().toggleWord(range.start)
      return
    }
    set((s) => ({ phraseRanges: s.phraseRanges.some((r) => r.start === range.start && r.end === range.end)
      ? s.phraseRanges.filter((r) => !(r.start === range.start && r.end === range.end))
      : [...s.phraseRanges, range] }))
  },
  removeSelection: (entry) => {
    if (get().addingRevision === get().revision) return
    const { reading } = get()
    const matches = (start: number, end = start) => {
      const selection = reading.select(start, end)
      return selection && selectionKey(selection) === selectionKey(entry)
    }
    set((s) => ({ selectedWords: new Set([...s.selectedWords].filter((index) => !matches(index))),
      phraseRanges: s.phraseRanges.filter((r) => !matches(r.start, r.end)) }))
  },
  clearSelection: () => {
    if (get().addingRevision !== get().revision) set({ selectedWords: new Set(), phraseRanges: [] })
  },
  addToVocab: async () => {
    const { selectedWords, phraseRanges, input, revision, adding, reading } = get()
    const entries = selectedEntries(reading, selectedWords, phraseRanges)
    if (!entries.length || adding) return null
    set({ adding: true, addingRevision: revision })
    try {
      const result = await window.api.addVocab(entries, input)
      catalogRequest += 1
      set((s) => ({
        ...(s.revision === revision ? { selectedWords: new Set<number>(), phraseRanges: [] } : {})
      }))
      void get().refreshCatalog()
      return result
    } finally {
      set({ adding: false, addingRevision: null })
    }
  },
  refreshCatalog: async () => {
    clearTimeout(catalogTimer)
    const request = ++catalogRequest
    const input = get().input
    if (!input.trim() || input.length > MAX_READING_LENGTH) return
    try {
      const marks = await window.api.getReadingMarks(input)
      if (request === catalogRequest) set({ marks, existedSelections: new Set(marks.map(selectionKey)), catalogStatus: 'ready' })
    } catch {
      if (request === catalogRequest) set({ catalogStatus: 'error', marks: [], existedSelections: new Set() })
    }
  },
  handleEvent: (e) => {
    if (e.requestId !== get().requestId) return
    if (e.type === 'chunk') set((s) => ({ output: s.output + e.delta, status: 'streaming' }))
    else if (e.type === 'done') set({ status: 'done', output: e.fullText, requestId: null,
      outputWarning: checkOutputForInjection(get().input, e.fullText).flagged })
    else set({ status: 'error', error: e.message, requestId: null })
  },
  bindEvents: () => {
    const offTranslate = window.api.onTranslateEvent((e) => get().handleEvent(e))
    const offVocab = window.api.onVocabChanged(() => {
      invalidateMarks()
      catalogTimer = setTimeout(() => void get().refreshCatalog(), 100)
    })
    void get().refreshCatalog()
    return () => { offTranslate(); offVocab(); invalidateMarks() }
  }
}))
