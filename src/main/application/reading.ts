import { IPC, type Commands } from '../../shared/ipc'
import { getSettings } from '../settings'
import { testConnection } from '../llm/client'
import { abortTranslate, runTranslate } from '../llm/translate'
import { normalizeSelections } from '../llm/normalizeWord'
import { addNormalizedVocab, deleteVocab, listVocab, updateVocabNote } from '../db/vocabRepo'
import { saveLookup } from '../services/lookupService'
import { getVocabViewEntry, queryVocabView } from '../services/vocabViewService'
import { cancelDetail, enqueueDetail, PAUSED_DETAIL, regenerateDetail, setVocabChangedListener } from '../services/vocabService'
import { modelSession } from '../services/modelSession'
import { getReadingMarks, hasVocabWord } from '../services/readingService'
import { createVocabImporter } from '../services/vocabImportService'
import type { HostPorts } from './ports'

type ReadingCommands = Pick<Commands,
  'translate' | 'abortTranslate' | 'testConnection' | 'listVocab' | 'getReadingMarks' | 'hasVocabWord' |
  'queryVocabView' | 'getVocabViewEntry' | 'exportVocab' | 'addVocab' | 'saveLookup' |
  'updateVocabNote' | 'deleteVocab' | 'regenerateDetail' | 'stageVocabImport' | 'finishVocabImport'>

function identifier(id: number): number {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('词条标识无效')
  return id
}

function requestKey(id: string) {
  if (typeof id !== 'string' || !id.trim() || id.length > 100) throw Error('请求标识无效')
  return id
}

export function reading({ emit, exportVocab }: HostPorts): ReadingCommands {
  const changed = () => emit(IPC.VocabChanged)
  const imports = createVocabImporter()
  let connection: { revision: string; result: ReturnType<typeof testConnection> } | undefined
  setVocabChangedListener(changed)

  return {
    async testConnection() {
      const { settings, revision } = modelSession()
      if (connection) {
        if (connection.revision === revision) return connection.result
        return { ok: false, message: '上一次连接测试仍在进行，请稍后再试。' }
      }
      // Remounting or reloading the renderer must not duplicate a paid request.
      const result = testConnection(settings).then(value => modelSession().revision === revision
        ? value : { ok: false, message: '模型配置已变更，上一次测试结果已失效。' })
      connection = { revision, result }
      try { return await result }
      finally { connection = undefined }
    },
    translate(requestId, text) {
      requestKey(requestId)
      void runTranslate(requestId, text, getSettings().llm, {
        chunk: delta => emit(IPC.LlmTranslateChunk, { requestId, delta }),
        done: fullText => emit(IPC.LlmTranslateDone, { requestId, fullText }),
        error: message => emit(IPC.LlmTranslateError, { requestId, message })
      })
    },
    abortTranslate: id => abortTranslate(requestKey(id)),
    listVocab: query => listVocab(query),
    getReadingMarks: context => getReadingMarks(context),
    hasVocabWord: word => hasVocabWord(word),
    // 仅注入查询条件。时间来自服务端，不能让第二个跨进程参数改写估值时刻。
    queryVocabView: query => queryVocabView(query),
    getVocabViewEntry: id => getVocabViewEntry(identifier(id)),
    exportVocab: format => exportVocab(format),
    stageVocabImport: chunk => imports.stage(chunk),
    finishVocabImport(token, commit) {
      const result = imports.finish(token, commit)
      if (result?.inserted) changed()
      return result
    },
    async addVocab(selections, context) {
      const { settings, revision } = modelSession()
      const sources = await normalizeSelections(selections, context, settings)
      // 保留已完成的归一和逐位置来源。切换配置后不能让新词进入下次启动的自动队列。
      const paused = revision !== modelSession().revision
      const result = addNormalizedVocab(sources, paused ? PAUSED_DETAIL : undefined)
      if (paused) {
        if (result.addedIds.length) result.detailPaused = true
      } else {
        for (const id of result.addedIds) enqueueDetail(id, revision)
      }
      changed()
      return result
    },
    saveLookup(id) {
      const result = saveLookup(requestKey(id))
      changed()
      return result
    },
    regenerateDetail: id => regenerateDetail(identifier(id)),
    updateVocabNote(id, note) {
      if (typeof note !== 'string') throw Error('备注须为文本')
      if (note.includes('\0')) throw Error('备注含有空字符（NUL），请移除后再保存。')
      if (/[\ud800-\udfff]/u.test(note)) throw Error('备注含有不完整的 Unicode 字符，请重新粘贴后再保存。')
      updateVocabNote(identifier(id), note)
      changed()
    },
    deleteVocab(id) {
      deleteVocab(identifier(id))
      cancelDetail(id)
      changed()
    }
  }
}
