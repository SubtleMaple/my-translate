import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { CorpusWord, RecommendationPage, RendererApi, VocabAddResult, WordLookup } from '../src/shared/types'
import { errorMessage } from '../src/renderer/src/lib/message'
import { useLookupStore } from '../src/renderer/src/stores/lookupStore'
import { useRecommendationStore } from '../src/renderer/src/stores/recommendationStore'
import { useSettingsStore } from '../src/renderer/src/stores/settingsStore'

const lookup = useLookupStore.getState
const queue = useRecommendationStore.getState
function fixture(api: Partial<RendererApi>, page: RecommendationPage | null = null) {
  Object.assign(globalThis, { window: { api } })
  useLookupStore.setState(useLookupStore.getInitialState(), true)
  useRecommendationStore.setState({ ...useRecommendationStore.getInitialState(), page }, true)
  useSettingsStore.setState(useSettingsStore.getInitialState(), true)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const result = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { result, resolve, reject }
}

function entry(word: string): WordLookup {
  return { id: word, word, original: word, explanation: '', context: '', phonetic: '', pos: '', brief: '', detail: '' }
}

function page(message: string, id = '', done = 0): RecommendationPage {
  return {
    message, modelRevision: 'first-config', items: [], feedback: [], generatedAt: 1, remainingCount: 0, batchSize: 10,
    estimatedLevel: 'B1', targetLevel: 'B1', coldLevel: null, adjustment: 0, topics: [], sampleSize: 3,
    totalWords: 3, needsLevel: false, stale: false, canGenerate: true,
    corpusProgress: id ? { id, done, total: 80 } : null,
    corpusCount: 0, corpusMode: 'local', corpusNotice: '', corpusPreview: { pending: [], batch: [] }
  }
}

function candidates(...words: string[]): RecommendationPage {
  return {
    ...page('local'), remainingCount: words.length,
    items: words.slice(0, 3).map(word => ({
      id: word, word, forms: [], family: word, level: 'B1', topic: 'general',
      reason: 'test', utility: 3, pos: 'n.', meaning: '示例'
    }))
  }
}

test('Electron 查词错误只展示业务提示，Android 文本保留，空消息使用兜底', () => {
  const message = '服务暂时不可用（503），请稍后重试'
  for (const prefix of ['LlmError: ', 'Error: ', '']) {
    assert.equal(errorMessage(Error("Error invoking remote method 'recommendation:lookup': " + prefix + message)), message)
  }
  assert.equal(errorMessage(Error(message)), message)
  assert.equal(errorMessage(Error("Error invoking remote method 'llm:lookup': LlmError: "), '查询失败'), '查询失败')
  assert.equal(errorMessage(null, '查询失败'), '查询失败')
})

test('推荐查询失败后重试保留原义项，重新编辑同一拼写才切换为普通查询', async () => {
  const calls: string[] = []
  fixture({
    lookupRecommendation: async (_id, card) => {
      calls.push(card)
      if (calls.length === 1) throw Error('temporary failure')
      return entry('bank')
    },
    lookupWord: async (_id, word) => { calls.push(word); return entry(word) }
  })
  lookup().setInput('bank')
  await lookup().search('river-bank')
  assert.equal(lookup().error, 'temporary failure')
  await lookup().search()
  assert.equal(lookup().result?.word, 'bank')
  lookup().setInput('bank')
  await lookup().search()
  assert.deepEqual(calls, ['river-bank', 'river-bank', 'bank'])
})

test('切换词条后旧收藏成功或报错都不影响新词条的收藏按钮', async () => {
  const first = deferred<VocabAddResult>()
  const second = deferred<VocabAddResult>()
  const saved = { added: ['first'], addedIds: [1], existed: [] }
  fixture({
    lookupWord: async (_id, word) => entry(word),
    saveLookup: async id => id === 'first' ? first.result : second.result
  })
  lookup().setInput('first')
  await lookup().search()
  const old = lookup().save()
  lookup().setInput('second')
  await lookup().search()
  const current = lookup().save()
  first.resolve(saved)
  assert.equal(await old, false)
  assert.equal(lookup().saving, true)
  lookup().setInput('')
  second.reject(Error('old result'))
  assert.equal(await current, false)
  assert.equal(lookup().saving, false)
  assert.equal(lookup().error, '')
})

test('预读期间取消不会触发生成，不会吞掉并发的本地词库刷新', async () => {
  const preflight = deferred<RecommendationPage>()
  const local = deferred<RecommendationPage>()
  let reads = 0
  let generations = 0
  fixture({
    getRecommendations: async request => {
      if (request?.allowGenerate !== false) generations++
      return ++reads === 1 ? preflight.result : local.result
    },
    abortRecommendations: async () => {}
  })
  const request = queue().load({ action: 'refresh' })
  const refresh = queue().load({ allowGenerate: false })
  queue().cancel()
  local.resolve(page('new'))
  preflight.resolve(page('old'))
  await Promise.all([refresh, request])
  assert.equal(generations, 0)
  assert.equal(queue().page?.message, 'new')
  assert.equal(queue().busy, false)
})

test('推荐预读期间更换配置只显示新缓存，主动刷新绑定最新版本', async () => {
  const fresh = { ...page('cache'), modelRevision: 'changed' }
  const revisions: (string | undefined)[] = []
  fixture({
    getRecommendations: async request => {
      if (request?.allowGenerate === false) return fresh
      revisions.push(request?.modelRevision)
      return { ...fresh, message: 'new' }
    }
  }, page('previous'))
  await queue().load()
  assert.match(queue().page?.message ?? '', /模型配置已变更/)
  assert.deepEqual(revisions, [])
  await queue().load({ action: 'refresh' })
  assert.deepEqual(revisions, ['changed'])
  assert.equal(queue().page?.message, 'new')
})

test('取消上一份文件后可立即换文件，迟到结果不导入，已提交的写入不重复执行', async () => {
  const first = deferred<CorpusWord[]>()
  const second = deferred<CorpusWord[]>()
  const commit = deferred<RecommendationPage>()
  const calls: string[] = []
  const document = [{ word: 'recent', count: 2 }]
  let oldSignal!: AbortSignal
  fixture({
    importCorpus: async words => { calls.push(words[0].word); return commit.result }
  }, page('existing'))
  const old = queue().importFile(signal => { oldSignal = signal; return first.result })
  queue().cancelImport()
  const current = queue().importFile(() => second.result)
  assert.ok(oldSignal.aborted)
  first.resolve([{ word: 'old', count: 1 }])
  await old
  assert.equal(queue().readingFile, true)
  second.resolve(document)
  await Promise.resolve()
  assert.equal(queue().readingFile, false)
  queue().cancelImport()
  await queue().importFile(async () => document)
  assert.equal(queue().importing, true)
  commit.resolve(page('imported'))
  await current
  assert.deepEqual(calls, ['recent'])
  assert.equal(queue().page?.message, 'imported')
  assert.equal(queue().importing, false)
})

test('文件解析失败保留现有批次，未生成任务的 AI 导入不发出精筛请求', async () => {
  let batches = 0
  const ai = { ...page('existing'), corpusMode: 'ai' as const }
  fixture({
    importCorpus: async () => ({ ...ai, message: 'empty' }),
    advanceCorpusReview: async () => { batches++; return ai }
  }, ai)
  await queue().importFile(async () => { throw Error('decode failed') })
  assert.equal(queue().importError, 'decode failed')
  assert.equal(queue().page, ai)
  await queue().importFile(async () => [{ word: 'known', count: 1 }])
  assert.equal(queue().importError, '')
  assert.equal(queue().page?.message, 'empty')
  assert.equal(batches, 0)
})

test('提取文件期间查询推荐词并返回，取消或读取失败仍只从本地补位，迟到的旧页无效', async () => {
  for (const outcome of ['cancel', 'failure']) {
    const before = candidates('bank', 'shore', 'river', 'stream')
    const file = deferred<CorpusWord[]>()
    const old = deferred<RecommendationPage>()
    let local = before
    const requests: unknown[] = []
    let imports = 0
    fixture({
      lookupRecommendation: async (_id, word) => {
        local = candidates('shore', 'river', 'stream')
        return entry(word)
      },
      getRecommendations: async request => {
        requests.push(request)
        return requests.length === 1 ? old.result : local
      },
      importCorpus: async () => { imports++; return before }
    }, before)
    const importing = queue().importFile(() => file.result)
    const stale = queue().load({ allowGenerate: false })
    lookup().setInput('bank')
    await lookup().search('bank')
    assert.equal(lookup().result?.word, 'bank')
    lookup().setInput('')
    await queue().load()
    const whileReading = queue().page
    if (outcome === 'cancel') {
      queue().cancelImport()
      file.resolve([{ word: 'late', count: 1 }])
    } else file.reject(Error('read failed'))
    old.resolve(before)
    await Promise.all([importing, stale])
    assert.equal(whileReading, local)
    assert.equal(queue().page?.remainingCount, 3)
    assert.deepEqual(queue().page?.items.map(item => item.word), ['shore', 'river', 'stream'])
    assert.equal(queue().importError, outcome === 'cancel' ? '' : 'read failed')
    assert.equal(imports, 0)
    assert.deepEqual(requests, [{ allowGenerate: false }, { allowGenerate: false }])
  }
})

test('返回推荐页的读取尚未完成时导入写入失败，仍接收已消费完的空队列', async () => {
  const file = deferred<CorpusWord[]>()
  const returning = deferred<RecommendationPage>()
  const requests: unknown[] = []
  fixture({
    getRecommendations: async request => { requests.push(request); return returning.result },
    importCorpus: async () => { throw Error('commit failed') }
  }, candidates('final'))
  const importing = queue().importFile(() => file.result)
  const reading = queue().load()
  file.resolve([{ word: 'recent', count: 1 }])
  await importing
  returning.resolve(candidates())
  await reading
  assert.deepEqual(requests, [{ allowGenerate: false }])
  assert.equal(queue().page?.remainingCount, 0)
  assert.deepEqual(queue().page?.items, [])
  assert.equal(queue().importError, 'commit failed')
})

test('写入语料或反馈过程中返回推荐，旧的写入回包不能还原已消费的卡片', async () => {
  for (const operation of ['import', 'feedback']) {
    const before = candidates('bank', 'shore')
    const after = candidates('shore')
    const write = deferred<RecommendationPage>()
    const requests: unknown[] = []
    fixture({
      getRecommendations: async request => { requests.push(request); return after },
      recommendationFeedback: async () => write.result,
      importCorpus: async () => write.result
    }, before)
    const writing = operation === 'import'
      ? queue().importFile(async () => [{ word: 'recent', count: 1 }])
      : queue().feedback('another', 'known')
    await Promise.resolve()
    await queue().load()
    const whileWriting = queue().page
    write.resolve(before)
    await writing
    assert.equal(whileWriting, after)
    assert.equal(queue().page, after)
    assert.equal(queue().page?.remainingCount, 1)
    assert.ok(requests.length > 0)
    for (const request of requests) assert.deepEqual(request, { allowGenerate: false })
  }
})

test('先发出的队列读取不能覆盖之后成功提交的反馈，失败的反馈不吞掉有效读取', async () => {
  for (const successful of [true, false]) {
    const read = deferred<RecommendationPage>()
    const feedback = deferred<RecommendationPage>()
    fixture({
      getRecommendations: async () => read.result,
      recommendationFeedback: async () => feedback.result
    }, candidates('bank', 'shore', 'river'))
    const reading = queue().load({ allowGenerate: false })
    const writing = queue().feedback('shore', 'known')
    if (successful) feedback.resolve(candidates('river'))
    else feedback.reject(Error('feedback failed'))
    await writing
    read.resolve(candidates('shore', 'river'))
    await reading
    assert.equal(queue().error, successful ? '' : 'feedback failed')
    assert.equal(queue().page?.remainingCount, successful ? 1 : 2)
    assert.equal(queue().page?.items[0].word, successful ? 'river' : 'shore')
  }
})

test('取消预读后立即开始本地操作，旧任务不能复用同一次队列读取的版本号', async () => {
  const preflight = deferred<RecommendationPage>()
  const feedback = deferred<RecommendationPage>()
  let calls = 0
  fixture({
    getRecommendations: async () => { calls++; return preflight.result },
    abortRecommendations: async () => {},
    recommendationFeedback: async () => feedback.result
  }, candidates('bank', 'shore'))
  const cancelled = queue().load({ action: 'refresh' })
  queue().cancel()
  const writing = queue().feedback('bank', 'known')
  preflight.resolve(candidates('expired'))
  await cancelled
  const duringWrite = queue()
  feedback.resolve(candidates('shore'))
  await writing
  assert.equal(calls, 1)
  assert.equal(duringWrite.busy, true)
  assert.equal(duringWrite.page?.items[0].word, 'bank')
  assert.equal(queue().page?.items[0].word, 'shore')
  assert.equal(queue().busy, false)
})

test('同一精筛任务暂停后继续，首轮迟到回包不能追加付费批次或重置操作状态', async () => {
  const first = deferred<RecommendationPage>()
  const second = deferred<RecommendationPage>()
  const paused = deferred<void>()
  const offsets: number[] = []
  const initial = page('before', 'same-job')
  fixture({
    advanceCorpusReview: async (_id, offset) => {
      offsets.push(offset)
      return offsets.length === 1 ? first.result : second.result
    },
    pauseCorpusReview: async () => paused.result,
    getRecommendations: async () => initial
  }, initial)
  const old = queue().continueReview()
  const pause = queue().pauseReview()
  await queue().continueReview()
  assert.deepEqual(offsets, [0])
  paused.resolve()
  await pause
  const current = queue().continueReview()
  first.resolve(page('late', 'same-job', 40))
  await old
  assert.equal(queue().reviewing, true)
  assert.equal(queue().page?.corpusProgress?.done, 0)
  assert.deepEqual(offsets, [0, 0])
  second.resolve(page('done'))
  await current
  assert.equal(queue().reviewing, false)
  assert.equal(queue().page?.message, 'done')
})

test('精筛推进时保留并发删除，迟到的本地页不回退已经完成的进度', async () => {
  const removal = deferred<RecommendationPage>()
  const finish = deferred<RecommendationPage>()
  const advanced = deferred<void>()
  const offsets: number[] = []
  fixture({
    removeCorpusWords: async () => removal.result,
    advanceCorpusReview: async (_id, offset) => {
      offsets.push(offset)
      if (!offset) return page('before', 'job', 40)
      advanced.resolve()
      return finish.result
    },
    getRecommendations: async () => page('remaining')
  }, page('before', 'job'))
  const review = queue().continueReview()
  const deleting = queue().removeCorpusWords(['obsolete'])
  await advanced.result
  removal.resolve(page('removed', 'job', 0))
  await deleting
  assert.equal(queue().page?.message, 'removed')
  assert.equal(queue().page?.corpusProgress?.done, 40)
  finish.resolve(page('remaining'))
  await review
  assert.equal(queue().page?.message, 'remaining')
  assert.deepEqual(offsets, [0, 40])
})

test('新任务出现时旧精筛不能继续、覆盖进度或把失败提示串到下一份文件', async () => {
  const old = deferred<RecommendationPage>()
  const next = page('other file', 'new-job')
  let reads = 0
  fixture({
    advanceCorpusReview: async () => old.result,
    getRecommendations: async () => { reads++; return next }
  }, page('first', 'old-job'))
  const active = queue().continueReview()
  await queue().load({ allowGenerate: false })
  old.reject(Error('late error'))
  await active
  assert.equal(queue().page, next)
  assert.equal(queue().reviewError, '')
  assert.equal(queue().reviewing, false)
  assert.equal(reads, 1)
})

test('精筛无推进即暂停，完成检查点的收尾无需再次循环请求', async () => {
  const paused = page('saved', 'job', 80)
  let steps = 0
  fixture({
    advanceCorpusReview: async () => ++steps === 1 ? paused : page('finished'),
    getRecommendations: async () => paused
  }, paused)
  await queue().continueReview()
  assert.match(queue().reviewError, /未推进/)
  assert.equal(queue().reviewing, false)
  await queue().continueReview()
  assert.equal(queue().page?.corpusProgress, null)
  assert.equal(queue().reviewError, '')
  assert.equal(steps, 2)
})

test('精筛中途更换已保存的密钥，保留首批结果，手动继续才可使用新版本', async () => {
  const revisions: (string | undefined)[] = []
  const next = { ...page('changed key', 'review', 40), modelRevision: 'updated-key' }
  fixture({
    advanceCorpusReview: async (_id, offset, revision) => {
      revisions.push(revision)
      if (!offset) return next
      return { ...page('completed'), modelRevision: 'updated-key' }
    },
    getRecommendations: async () => next
  }, page('ready', 'review'))
  await queue().continueReview()
  assert.deepEqual(revisions, ['first-config'])
  assert.equal(queue().page?.corpusProgress?.done, 40)
  assert.match(queue().reviewError, /模型设置已更改/)
  assert.equal(queue().reviewing, false)
  await queue().continueReview()
  assert.deepEqual(revisions, ['first-config', 'updated-key'])
  assert.equal(queue().reviewError, '')
  assert.equal(queue().page?.message, 'completed')
})

test('等待精筛响应期间切换提供商，即使旧页尚未更新也不自动发送下一批', async () => {
  const first = deferred<RecommendationPage>()
  let calls = 0
  fixture({
    advanceCorpusReview: async () => { calls++; return first.result },
    getRecommendations: async () => ({ ...page('other provider', 'review', 40), modelRevision: 'other' })
  }, page('ready', 'review'))
  const running = queue().continueReview()
  const { settings } = useSettingsStore.getState()
  useSettingsStore.setState({ settings: { ...settings, llm: { ...settings.llm, type: 'anthropic' } } })
  first.resolve(page('from old provider', 'review', 40))
  await running
  assert.equal(calls, 1)
  assert.match(queue().reviewError, /模型设置已更改/)
  assert.equal(queue().page?.corpusProgress?.done, 40)
})

test('相同设置再次保存或调整外观不打断精筛，每批都传入同一个版本', async () => {
  const calls: (string | undefined)[] = []
  fixture({
    advanceCorpusReview: async (_id, offset, revision) => {
      calls.push(revision)
      const settings = structuredClone(useSettingsStore.getState().settings)
      settings.ui.theme = 'light'
      useSettingsStore.setState({ settings })
      return offset ? page('complete') : page('first', 'review', 40)
    }
  }, page('ready', 'review'))
  await queue().continueReview()
  assert.deepEqual(calls, ['first-config', 'first-config'])
  assert.equal(queue().reviewError, '')
  assert.equal(queue().page?.message, 'complete')
})

test('解析文件或准备预览复筛期间更换模型，待审任务只保留在本地', async () => {
  for (const source of ['file', 'preview']) {
    let calls = 0
    const pending = { ...page('prepared', 'review'), modelRevision: 'changed' }
    fixture({
      importCorpus: async () => pending,
      reviewCorpusWords: async () => pending,
      advanceCorpusReview: async () => { calls++; return page('unexpected') },
      getRecommendations: async () => pending
    }, { ...page('ready'), corpusMode: 'ai' })
    if (source === 'file') await queue().importFile(async () => [{ word: 'granite', count: 1 }])
    else await queue().reviewCorpusWords(['granite'])
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls, 0)
    assert.equal(queue().page?.corpusProgress?.done, 0)
    assert.match(queue().reviewError, /模型设置已更改/)
  }
})

test('缺少模型版本时仅允许本地核对，仍不明确则保留进度', async () => {
  let reads = 0
  let calls = 0
  const missing = { ...page('unknown', 'review'), modelRevision: undefined }
  fixture({
    getRecommendations: async request => {
      assert.equal(request?.allowGenerate, false)
      reads++
      return missing
    },
    advanceCorpusReview: async () => { calls++; return page('unexpected') }
  }, missing)
  await queue().continueReview()
  assert.equal(reads, 1)
  assert.equal(calls, 0)
  assert.match(queue().reviewError, /无法确认当前模型设置/)
  assert.equal(queue().page?.corpusProgress?.id, 'review')
})
