import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { definitionPages } from '../src/renderer/src/components/vocab/definitionPages'
import { layoutWordCloud, nearestWord, type PlacedWord } from '../src/renderer/src/lib/wordCloud'
import { useVocabStore } from '../src/renderer/src/stores/vocabStore'
import { useReviewStore } from '../src/renderer/src/stores/reviewStore'
import type { ReviewSessionView, VocabViewData } from '../src/shared/types'

const empty: VocabViewData = {
  entries: [], matchedCount: 0, evaluatedAt: 1,
  stageCounts: { unseen: 0, fragile: 0, learning: 0, developing: 0, stable: 0 }
}

test('概览进入指定阶段会清除旧列表、页码、输入、防抖和详情，过期回包不可复活', async () => {
  const state = useVocabStore.getState
  let reads = 0
  let finish!: (result: VocabViewData) => void
  ;(globalThis as any).window = { api: {
    queryVocabView: () => {
      reads++
      return new Promise<VocabViewData>(resolve => { finish = resolve })
    }
  } }
  useVocabStore.setState({
    search: 'old', searchInput: 'old', viewMode: 'cloud', cloudMetric: 'count',
    sortBy: 'risk', listPage: 2, scrollOffset: 700, evaluatedAt: 91, matchedCount: 23
  })
  const stale = state().refresh()
  state().setSearchInput('new')
  state().selectEntry(8)
  state().toggleExpand(9)
  state().showStage('stable')
  assert.equal(reads, 1, '由生词本挂载发起新查询')
  finish({ ...empty, evaluatedAt: 92 })
  await stale
  await new Promise(resolve => setTimeout(resolve, 330))
  assert.equal(reads, 1)
  const s = state()
  assert.equal(s.evaluatedAt, 0)
  assert.equal(s.matchedCount, 0)
  assert.equal(s.learningFilter, 'stable')
  assert.equal(s.searchInput, '')
  assert.equal(s.search, '')
  assert.equal(s.selectedId, null)
  assert.equal(s.expandedId, null)
  assert.equal(s.listPage, 0)
  assert.equal(s.scrollOffset, 0)
  assert.equal(s.loading, true)
  assert.equal(s.viewMode, 'cloud')
  assert.equal(s.cloudMetric, 'count')
  assert.equal(s.sortBy, 'risk')

  const hidden = state().refresh()
  state().suspend(730)
  finish({ ...empty, evaluatedAt: 93 })
  await hidden
  assert.equal(state().evaluatedAt, 0)
  assert.equal(state().scrollOffset, 730)
  assert.equal(state().loading, false)
})

test('未保存备注按词条隔离，旧保存确认不会抹掉重新打开后的修改', () => {
  const state = useVocabStore.getState
  state().editNote(3, 'first')
  state().editNote(4, '')
  state().editNote(3, 'new')
  state().suspend()
  state().editNote(3, null, 'first')
  assert.equal(state().drafts.get(3), 'new')
  assert.equal(state().drafts.get(4), '')
  state().editNote(3, null, 'new')
  state().editNote(4, null)
  assert.equal(state().drafts.size, 0)
})

test('同条件刷新失败保留旧快照，改变条件后失败不再显示无关结果', async () => {
  const state = useVocabStore.getState
  let fail = false
  ;(globalThis as any).window = { api: {
    queryVocabView: async () => {
      if (fail) throw Error('offline')
      return { ...empty, matchedCount: 123 }
    }
  } }
  await state().refresh()
  fail = true
  await state().refresh()
  assert.equal(state().matchedCount, 123)
  assert.ok(state().error)
  state().setSearchInput('another')
  await state().refresh()
  assert.equal(state().matchedCount, 0)
  assert.equal(state().search, 'another')
  assert.ok(state().error)
})

test('自测只在同一搜索内沿用范围，创建后失去回包会核实已有轮次', async () => {
  const state = useReviewStore.getState
  useReviewStore.setState({ config: { mode: 'random', size: 20, search: 'same' } })
  state().open('same')
  assert.equal(state().config.search, 'same')
  state().close()
  state().open('different')
  assert.deepEqual(state().config, { mode: 'random', size: 20 })
  useReviewStore.setState({ config: { mode: 'smart', size: 10, search: 'prior' } })
  state().open()
  assert.equal(state().config.search, undefined)

  let starts = 0, checks = 0
  const active = { id: 'created', status: 'active' } as ReviewSessionView
  ;(globalThis as any).window = { api: {
    startReview: async () => { starts++; throw Error('reply lost') },
    reviewOverview: async () => {
      checks++
      return { eligible: 1, fresh: 1, due: 0, unavailable: 0, active }
    }
  } }
  await state().start()
  assert.equal(starts, 1)
  assert.equal(checks, 1)
  assert.equal(state().overview!.active?.id, 'created')
  assert.match(state().error, /reply lost/)
  assert.equal(state().busy, false)
  assert.equal(state().session, null)
})

test('触摸词云的点击区域不重叠，异常测量回到补充列表，方向键按空间位置移动', () => {
  const words = Array.from({ length: 450 }, (_, id) => ({ id, word: 'w' + id, fontSize: 14 + id % 25 }))
  const measure = (word: string, size: number) => ({
    width: word === 'w449' ? NaN : word.length * size * 0.55, ascent: size * 0.8, descent: size * 0.2, left: 0
  })
  const { placed, unplaced } = layoutWordCloud(words, 296, 495, measure, 40)
  assert.ok(placed.length > 15)
  assert.ok(unplaced.includes(449))
  assert.equal(new Set([...placed.map(word => word.id), ...unplaced]).size, 450)
  for (const [i, entry] of placed.entries()) {
    assert.ok(entry.width >= 40 && entry.height >= 40)
    assert.ok(entry.x + entry.width <= 296 && entry.y + entry.height <= 495)
    for (const other of placed.slice(i + 1)) {
      assert.ok(entry.x + entry.width <= other.x || other.x + other.width <= entry.x ||
        entry.y + entry.height <= other.y || other.y + other.height <= entry.y)
    }
  }
  const point = (id: number, x: number, y: number): PlacedWord => ({ ...placed[0], id, x, y })
  const center = point(1, 50, 50)
  const cloud = [center, point(2, 55, 80), point(3, 20, 50), point(4, 70, 50), point(5, 50, 0)]
  assert.equal(nearestWord(cloud, center, 'ArrowLeft')?.id, 3)
  assert.equal(nearestWord(cloud, center, 'ArrowRight')?.id, 4)
  assert.equal(nearestWord(cloud, center, 'ArrowDown')?.id, 2)
  assert.equal(nearestWord(cloud, center, 'ArrowUp')?.id, 5)
  assert.equal(nearestWord(cloud, cloud[2], 'ArrowLeft'), undefined)
  assert.equal(nearestWord(cloud, cloud[2], 'PageDown')?.id, 4)
  assert.equal(nearestWord(cloud, cloud[2], 'PageUp')?.id, 2)
  assert.equal(nearestWord(cloud, center, 'End')?.id, 5)
  assert.equal(nearestWord(cloud, cloud[1], 'Home')?.id, 1)
  assert.equal(nearestWord(cloud, center, 'Tab'), undefined)
})

test('超长释义优先按段落分隔，不丢字符且不切开 emoji 和换行符', () => {
  const text = 'x'.repeat(11999) + '🦋' + 'a'.repeat(11997) + '\r\n' +
    'b'.repeat(7200) + '\n\n' + '长'.repeat(250_000)
  const pages = definitionPages(text)
  assert.equal(pages.join(''), text)
  assert.ok(pages.every(page => page.length <= 12000 && !/[\r\uD800-\uDBFF]$/.test(page)))
  assert.ok(pages.some(page => page.endsWith('\n\n')))
  assert.deepEqual(definitionPages('short'), ['short'])
})
