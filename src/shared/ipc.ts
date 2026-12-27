/**
 * IPC 频道名常量：主进程 handle / 渲染进程 invoke 的唯一来源
 * 禁止在业务代码中硬编码频道字符串
 */
export const IPC = {
  // ---------- settings（渲染 → 主，invoke/handle） ----------
  SettingsGet: 'settings:get',
  SettingsSet: 'settings:set',

  // ---------- llm ----------
  LlmTranslate: 'llm:translate',
  LlmTranslateAbort: 'llm:translate:abort',
  LlmTestConnection: 'llm:test-connection',
  LlmRegenerateDetail: 'llm:regenerate-detail',
  LlmLookup: 'llm:lookup',
  LlmLookupAbort: 'llm:lookup:abort',
  LookupSave: 'lookup:save',
  RecommendationGet: 'recommendation:get', // RecommendationPage：最多三张卡片 + 本批剩余数
  RecommendationAbort: 'recommendation:abort',
  CorpusMode: 'corpus:mode',
  CorpusAdvance: 'corpus:advance',
  CorpusPause: 'corpus:pause',
  CorpusDiscard: 'corpus:discard',
  CorpusImport: 'recommendation:import-corpus',
  CorpusReviewExisting: 'corpus:review-existing',
  CorpusRemoveMany: 'corpus:remove-many',
  CorpusRemove: 'recommendation:remove-corpus-word',
  RecommendationFeedback: 'recommendation:feedback',
  RecommendationUndo: 'recommendation:undo',
  RecommendationPreference: 'recommendation:preference',
  RecommendationLookup: 'recommendation:lookup',
  // 主 → 渲染（webContents.send）
  LlmTranslateChunk: 'llm:translate:chunk',
  LlmTranslateDone: 'llm:translate:done',
  LlmTranslateError: 'llm:translate:error',

  // ---------- vocab ----------
  VocabList: 'vocab:list',
  ReadingMarks: 'vocab:reading-marks',
  HasVocabWord: 'vocab:has-word',
  StudySnapshot: 'review:study-snapshot',
  StudyPage: 'review:study-page',
  VocabViewQuery: 'vocab:view-query',
  VocabViewEntry: 'vocab:view-entry',
  VocabExport: 'vocab:export',
  VocabImportStage: 'vocab:import-stage',
  VocabImportFinish: 'vocab:import-finish',
  VocabAdd: 'vocab:add', // VocabSelection[] + 原文，必须携带每个目标的位置
  VocabUpdateNote: 'vocab:update-note',
  VocabDelete: 'vocab:delete',
  // 主 → 渲染
  VocabChanged: 'vocab:changed',

  ReviewOverview: 'review:overview',
  ReviewStart: 'review:start',
  ReviewGet: 'review:get',
  ReviewReveal: 'review:reveal',
  ReviewRate: 'review:rate',
  ReviewSkip: 'review:skip',
  ReviewUndo: 'review:undo',
  ReviewEnd: 'review:end',
  ReviewChanged: 'review:changed',

  // ---------- window ----------
  WindowSetAlwaysOnTop: 'window:set-always-on-top',
  WindowSetOpacity: 'window:set-opacity',
  WindowMinimize: 'window:minimize',
  WindowClose: 'window:close',
  // 主 → 渲染
  WindowAlwaysOnTopChanged: 'window:always-on-top-changed'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

import type { RendererApi } from './types'

/** 双端调用白名单。事件订阅和平台信息无法经 invoke 调用。 */
export type CommandName = {
  [K in keyof RendererApi]: RendererApi[K] extends (...args: never[]) => Promise<unknown> ? K : never
}[keyof RendererApi]
export type Commands = {
  [K in CommandName]: (...args: Parameters<RendererApi[K]>) =>
    ReturnType<RendererApi[K]> | Awaited<ReturnType<RendererApi[K]>>
}
export const COMMANDS = {
  getSettings: IPC.SettingsGet,
  setSettings: IPC.SettingsSet,
  testConnection: IPC.LlmTestConnection,
  lookupWord: IPC.LlmLookup,
  lookupRecommendation: IPC.RecommendationLookup,
  abortLookup: IPC.LlmLookupAbort,
  saveLookup: IPC.LookupSave,
  getRecommendations: IPC.RecommendationGet,
  abortRecommendations: IPC.RecommendationAbort,
  recommendationFeedback: IPC.RecommendationFeedback,
  undoRecommendationFeedback: IPC.RecommendationUndo,
  setRecommendationPreference: IPC.RecommendationPreference,
  importCorpus: IPC.CorpusImport,
  setCorpusMode: IPC.CorpusMode,
  advanceCorpusReview: IPC.CorpusAdvance,
  pauseCorpusReview: IPC.CorpusPause,
  discardCorpusReview: IPC.CorpusDiscard,
  reviewCorpusWords: IPC.CorpusReviewExisting,
  removeCorpusWords: IPC.CorpusRemoveMany,
  removeCorpusWord: IPC.CorpusRemove,
  translate: IPC.LlmTranslate,
  abortTranslate: IPC.LlmTranslateAbort,
  listVocab: IPC.VocabList,
  getReadingMarks: IPC.ReadingMarks,
  hasVocabWord: IPC.HasVocabWord,
  studySnapshot: IPC.StudySnapshot,
  studyPage: IPC.StudyPage,
  queryVocabView: IPC.VocabViewQuery,
  getVocabViewEntry: IPC.VocabViewEntry,
  exportVocab: IPC.VocabExport,
  stageVocabImport: IPC.VocabImportStage,
  finishVocabImport: IPC.VocabImportFinish,
  addVocab: IPC.VocabAdd,
  updateVocabNote: IPC.VocabUpdateNote,
  deleteVocab: IPC.VocabDelete,
  regenerateDetail: IPC.LlmRegenerateDetail,
  reviewOverview: IPC.ReviewOverview,
  startReview: IPC.ReviewStart,
  getReview: IPC.ReviewGet,
  revealReview: IPC.ReviewReveal,
  rateReview: IPC.ReviewRate,
  skipReview: IPC.ReviewSkip,
  undoReview: IPC.ReviewUndo,
  endReview: IPC.ReviewEnd,
  setAlwaysOnTop: IPC.WindowSetAlwaysOnTop,
  setOpacity: IPC.WindowSetOpacity,
  minimizeWindow: IPC.WindowMinimize,
  closeWindow: IPC.WindowClose
} as const satisfies Record<CommandName, IpcChannel>
