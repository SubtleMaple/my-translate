import { create } from 'zustand'
import type { ReviewCommand, ReviewConfig, ReviewOverview, ReviewRating, ReviewSessionView } from '@shared/types'

interface ReviewStore {
  visible: boolean
  busy: boolean
  error: string
  config: ReviewConfig
  overview: ReviewOverview | null
  session: ReviewSessionView | null
  open: (currentSearch?: string) => void
  close: () => void
  configure: (patch: Partial<ReviewConfig>) => void
  load: () => Promise<void>
  start: () => Promise<void>
  resume: (id: string) => Promise<void>
  reveal: () => Promise<void>
  rate: (rating: ReviewRating) => Promise<void>
  skip: () => Promise<void>
  undo: () => Promise<void>
  end: () => Promise<void>
  setup: () => void
}

function describe(error: unknown) {
  return error instanceof Error && error.message
    ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : '自测操作失败，请重试。'
}

export const useReviewStore = create<ReviewStore>((set, get) => {
  let refreshQueued = false

  async function read() {
    const { session, config } = get()
    if (session) set({ session: await window.api.getReview(session.id) })
    else set({ overview: await window.api.reviewOverview(config.search) })
  }

  // One action at a time, with at most one coalesced refresh after it. Closing
  // the view does not cancel or replay a grade already sent to the service.
  async function run(operation?: () => Promise<ReviewSessionView>) {
    if (get().busy) {
      if (!operation) refreshQueued = true
      return
    }
    set({ busy: true, error: '' })
    try {
      if (operation) set({ session: await operation() })
      else await read()
    } catch (error) {
      set({ error: describe(error) })
      if (operation) {
        // A lost reply may follow a successful commit, even for a new session.
        try { await read() } catch { /* Keep the original diagnostic. */ }
      }
    } finally {
      set({ busy: false })
      if (refreshQueued) {
        refreshQueued = false
        void run()
      }
    }
  }

  function command(): ReviewCommand | null {
    const { session } = get()
    return session?.status === 'active' && session.question
      ? { sessionId: session.id, questionId: session.question.id, revision: session.revision }
      : null
  }

  return {
    visible: false, busy: false, error: '',
    config: { mode: 'smart', size: 10 }, overview: null, session: null,

    open(currentSearch) {
      if (get().busy) { set({ visible: true }); return }
      const { mode, size, search } = get().config
      // Keep an explicitly chosen scope only if the user is still looking
      // at that search. A new search or a visit from the overview starts fresh.
      const config = search && search === currentSearch ? { mode, size, search } : { mode, size }
      set({ visible: true, config, session: null, overview: null, error: '' })
    },
    close: () => set({ visible: false }),
    configure(patch) {
      if (get().busy) return
      set({ config: { ...get().config, ...patch } })
      if ('search' in patch && get().visible && !get().session) {
        set({ overview: null })
        void run()
      }
    },
    load: () => run(),
    start: () => run(() => window.api.startReview(get().config)),
    resume: id => run(() => window.api.getReview(id)),
    async reveal() {
      const value = command()
      if (value && !get().session?.answer) await run(() => window.api.revealReview(value))
    },
    async rate(rating) {
      const value = command()
      if (value && get().session?.answer) await run(() => window.api.rateReview(value, rating))
    },
    async skip() {
      const value = command()
      if (value) await run(() => window.api.skipReview(value))
    },
    async undo() {
      const { session } = get()
      if (session?.canUndo) await run(() => window.api.undoReview(session.id, session.revision))
    },
    async end() {
      const { session } = get()
      if (session?.status === 'active') await run(() => window.api.endReview(session.id, session.revision))
    },
    setup() {
      if (get().busy) return
      set({ session: null, overview: null, error: '' })
      void run()
    }
  }
})
