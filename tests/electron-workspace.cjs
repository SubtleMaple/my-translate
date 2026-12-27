// Exercise the shipped UI and IPC against a disposable profile with no model access.
const { app, BrowserWindow, net } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const root = path.resolve(__dirname, '..')
const qa = path.join(root, 'docs', 'qa-reading-workspace')
fs.mkdirSync(qa, { recursive: true })
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'my-translate-workspace-'))
process.env.MY_TRANSLATE_USER_DATA = profile
delete process.env.ELECTRON_RENDERER_URL
app.setPath('userData', profile)
app.setAppPath(root)
app.commandLine.appendSwitch('force-device-scale-factor', '1')

const modelRequests = []
net.fetch = async () => { modelRequests.push(true); throw Error('Offline check tried to call a provider') }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
let win
const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
async function until(fn, name) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (await fn()) return
    await sleep(45)
  }
  throw Error('Timeout waiting for ' + name)
}
const waitFor = selector => until(() => run(selector => !!document.querySelector(selector), selector), selector)
const click = selector => run(selector => {
  const el = document.querySelector(selector)
  if (!el || el.disabled) throw Error('Unavailable ' + selector)
  el.click()
}, selector)
const button = text => run(text => {
  const element = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text && !b.disabled)
  if (!element) throw Error('Missing ' + text)
  element.click()
}, text)
const fill = (selector, text) => run((selector, text) => {
  const node = document.querySelector(selector)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, text)
  node.dispatchEvent(new Event('input', { bubbles: true }))
}, selector, text)
async function page(index, view) {
  await run(index => window.dispatchEvent(new KeyboardEvent('keydown', { key: String(index), ctrlKey: true, bubbles: true })), index)
  await waitFor('main[data-view="' + view + '"]')
  assert.equal(await run(() => document.querySelectorAll('nav [aria-current=page]').length), 1)
}
async function capture(label, width, height) {
  win.setSize(width, height)
  await sleep(270)
  const layout = await run(() => {
    const main = document.querySelector('main')
    const modal = document.querySelector('[role=dialog]')
    return { width: innerWidth, height: innerHeight,
      over: [document.documentElement, main, modal].filter(Boolean).filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.tagName) }
  })
  const screenshot = await win.webContents.capturePage()
  fs.writeFileSync(path.join(qa, label + '.png'), screenshot.toPNG())
  assert.deepEqual(layout.over, [], label + ' horizontal overflow')
  assert.equal(layout.width, width)
  assert.equal(layout.height, height)
}
async function reading() {
  await waitFor('#source-text')
  if (await run(() => document.documentElement.classList.contains('dark'))) {
    await click('[title="切换深浅色"]')
    await until(() => run(() => !document.documentElement.classList.contains('dark')), 'light')
  }
  await capture('reading', 480, 684)
  await capture('reading-narrow', 340, 420)
  await button('试读本地例句')
  await waitFor('[data-word-index="0"]')
  assert.equal(await run(() => document.body.innerText.includes('最后一缕阳光')), true)
  await click('[data-word-index="2"]')
  await button('选短语')
  await click('[data-word-index="5"]')
  await button('取消选择')
  await click('[data-word-index="6"]')
  assert.equal(await run(() => document.querySelectorAll('[data-selection-key]').length), 0)
  await click('[data-word-index="7"]')
  await button('切回选单词')
  await click('[data-word-index="2"]')
  assert.equal(await run(() => document.querySelectorAll('[data-selection-key]').length), 2)
  assert.ok(await run(() => document.body.innerText.includes('last light')))
  await capture('sample', 980, 755)
  await click('[title="清空"]')
  const long = Array(179).fill('one').concat('carry', 'on', ...Array(221).fill('two')).join(' ')
  await fill('#source-text', long)
  await waitFor('[data-word-index="179"]')
  assert.equal(await run(() => document.querySelectorAll('[data-word-index]').length), 180)
  await button('选短语')
  await click('[data-word-index="179"]')
  await click('[aria-label="下一段"]')
  await waitFor('[data-word-index="180"]')
  await click('[data-word-index="180"]')
  await waitFor('[data-selection-key]')
  const start = long.indexOf('carry')
  const selected = await run(() => document.querySelector('[data-selection-key]').dataset.selectionKey)
  assert.equal(selected, start + ':' + (start + 'carry on'.length))
  const offsets = () => run(() => [document.querySelector('main').scrollTop, document.querySelector('[data-word-index="180"]').parentElement.scrollTop])
  await run(() => {
    document.querySelector('main').scrollTop = 130
    document.querySelector('[data-word-index="180"]').parentElement.scrollTop = 92
  })
  const before = await offsets()
  assert.ok(before.every(value => value > 0))
  await page(5, 'settings')
  await page(1, 'translate')
  await waitFor('[data-word-index="180"]')
  assert.deepEqual(await offsets(), before)
  await click('[title="极简模式"]')
  await waitFor('[title="退出极简模式"]')
  await click('[title="退出极简模式"]')
  await waitFor('[data-word-index="180"]')
  await run(() => {
    const jump = document.querySelector('[aria-label="跳至段落"]')
    jump.value = '2'
    jump.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor('[data-word-index="360"]')
  assert.equal(await run(() => document.querySelector('[data-selection-key]').dataset.selectionKey), selected)
  await fill('#source-text', 'another text')
  await waitFor('[data-word-index="0"]')
  assert.equal(await run(() => document.querySelectorAll('[data-selection-key]').length), 0)
  await click('[title="清空"]')
  await fill('#source-text', 'a'.repeat(100001))
  await waitFor('#source-text[aria-invalid="true"]')
  assert.equal(await run(() => document.querySelector('#source-text').value.length), 100001)
  await click('[title="清空"]')
  console.log('PASS anchor cancellation, cross-page phrase, jump, position restore, 100,001-character input retained')
}

// Include a v1 legacy task, a duplicate and an original user note larger than one RPC chunk.
function chooseFile() {
  const words = 'harbor tide meadow valley journey horizon breeze luminous wander linger distant delicate sunset peak shore explore bloom delight observe restore listen quiet patience sunlight river rainfall ocean lantern shelter summit'.split(' ')
  const glosses = ['港湾，避风港', '潮汐', '草地，牧场', '山谷', '旅程', '地平线', '微风', '发光的，明亮的',
    '漫步', '徘徊，逗留', '遥远的', '精致的，易碎的', '日落', '山峰，顶点', '岸，海滨', '探索',
    '开花', '喜悦', '观察', '恢复', '倾听', '安静的', '耐心', '阳光', '河流', '降雨量', '海洋', '灯笼', '庇护所', '山顶']
  const entries = words.concat('unwritten', 'Harbor').map((word, i) => {
    const createdAt = Date.now() - (i % 13) * 86400000
    return {
      id: 100 + i, word, phonetic: i ? '' : '/ˈhɑːrbər/',
      pos: [7, 10, 11, 21].includes(i) ? 'adj.' : [8, 9, 15, 16, 18, 19, 20].includes(i) ? 'v.' : 'n.',
      brief: glosses[i] || '',
      status: word === 'unwritten' ? 'pending' : 'ready', failReason: '', count: i % 8 + 1, createdAt, updatedAt: createdAt,
      detail: '### 释义\n' + (glosses[i] || '') + '\n\n[仅保留文本](https://example.invalid) ![不可加载](https://example.invalid/picture)',
      note: word === 'sunset' ? '🌊'.repeat(40001) : '',
      contextSentence: i ? '' : 'A sheltered harbor.', sources: []
    }
  })
  const doc = {
    schemaVersion: 1, application: { name: 'My Translate', version: '0.3.0' },
    exportedAt: new Date().toISOString(), entryCount: entries.length, timestampUnit: 'unix-milliseconds',
    selectionOffsets: { unit: 'UTF-16 code units', startInclusive: true, endExclusive: true }, entries
  }
  const dt = new DataTransfer()
  dt.items.add(new File([JSON.stringify(doc)], 'reading.json', { type: 'application/json' }))
  const input = document.querySelector('input[aria-label="选择旧词库 JSON"]')
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return words.length + 1
}
async function migration() {
  await page(5, 'settings')
  await waitFor('#api-key')
  const count = await run(chooseFile)
  await waitFor('[role=dialog]')
  assert.equal(await run(async () => (await window.api.listVocab()).length), 0)
  await capture('migration', 380, 560)
  await button('取消')
  await until(() => run(() => !document.querySelector('[role=dialog]')), 'cancel')
  assert.equal(await run(async () => (await window.api.listVocab()).length), 0)
  await run(chooseFile)
  await waitFor('[role=dialog]')
  await button('确认导入')
  await until(() => run(() => document.body.innerText.includes('已导入 ')), 'report')
  const entries = await run(() => window.api.listVocab())
  assert.equal(entries.length, count)
  assert.equal(entries.find(e => e.word === 'unwritten').status, 'failed')
  assert.equal(entries.find(e => e.word === 'sunset').note, '🌊'.repeat(40001))
  assert.equal(entries.find(e => e.word === 'harbor').count, 1)
  await run(chooseFile)
  await waitFor('[role=dialog]')
  assert.equal(await run(() => [...document.querySelectorAll('[role=dialog] button')].find(el => el.textContent.trim() === '确认导入').disabled), true)
  await button('取消')
  await until(() => run(() => !document.querySelector('[role=dialog]')), 'close duplicate import')
  console.log('PASS preview, cancel, confirm, duplicate check and pending migration without automatic generation')
  return count
}

async function settings() {
  await page(5, 'settings')
  await waitFor('#api-key')
  await fill('#base-url', 'https://example.invalid/v1')
  await fill('#model', 'example-model')
  for (const empty of ['', '   ']) {
    await fill('#api-key', 'temporary-value')
    await click('[aria-label="查看新密钥"]')
    assert.equal(await run(() => document.querySelector('#api-key').type), 'text')
    await fill('#api-key', empty)
    assert.equal(await run(() => document.querySelector('#api-key').type), 'password')
  }
  await fill('#api-key', 'test-disposable-key')
  assert.equal(await run(() => document.querySelector('#api-key').type), 'password')
  await button('保存设置')
  await until(() => run(() => !document.querySelector('#api-key').value && document.body.innerText.includes('已存密钥')), 'saved')
  await fill('#api-key', '     ')
  await button('保存设置')
  await until(() => run(() => document.body.innerText.includes('设置已保存')), 'whitespace')
  const view = await run(() => window.api.getSettings())
  assert.equal(view.llm.openai.hasApiKey, true)
  assert.equal('apiKey' in view.llm.openai, false)
  assert.equal(JSON.stringify(view).includes('test-disposable-key'), false)
  const offline = net.fetch
  let count = 0
  let complete
  const delayed = new Promise(resolve => { complete = resolve })
  net.fetch = async () => { count++; return delayed }
  try {
    await button('测试连接')
    await until(() => count === 1, 'one simulated connection test')
    await page(1, 'translate')
    await page(5, 'settings')
    await waitFor('form button[aria-busy=true]')
    assert.ok(await run(() => document.querySelector('form button[aria-busy=true]').matches(':disabled')))
    await run(() => {
      document.querySelector('form button[aria-busy=true]').click()
      window.repeatedTest = window.api.testConnection()
    })
    await sleep(150)
    assert.equal(count, 1)
    complete(Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Hi' } }] }))
    assert.ok((await run(() => window.repeatedTest)).ok)
    await until(() => run(() => document.body.innerText.includes('连接成功')), 'result after returning to settings')
    assert.equal(count, 1)
    console.log('PASS navigating during a delayed mock connection test preserves status and makes only one request')
  } finally { net.fetch = offline }
  await fill('#base-url', 'https://second.invalid/v1')
  assert.ok(await run(() => !document.body.innerText.includes('连接成功')))
  await button('保存设置')
  await waitFor('form [role=alert]')
  assert.equal((await run(() => window.api.getSettings())).llm.openai.baseURL, 'https://example.invalid/v1')
  await button('移除密钥')
  await button('保存设置')
  await until(() => run(async () => !(await window.api.getSettings()).llm.openai.hasApiKey), 'remove')
  console.log('PASS secret stays in main, whitespace preserves and explicit removal clears')
}

// Simulate real elapsed review days exclusively inside the isolated main process.
async function practice() {
  const clock = Date.now
  const today = new Date()
  let answered = 0
  try {
    for (const [days, size] of [[12, 7], [8, 8], [6, 6], [4, 3], [3, 5], [2, 8], [1, 4], [0, 7]]) {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days, 0, 0).getTime()
      Date.now = () => at
      const result = await run(async size => {
        let session = await window.api.startReview({ mode: 'smart', size })
        let n = 0
        while (session.question && n < size) {
          const command = { sessionId: session.id, questionId: session.question.id, revision: session.revision }
          await window.api.revealReview(command)
          session = await window.api.rateReview(command, [3, 4, 2, 3][n++ % 4])
        }
        return { status: session.status, n }
      }, size)
      assert.equal(result.status, 'completed')
      answered += result.n
    }
  } finally { Date.now = clock }
  const data = await run(() => window.api.studySnapshot())
  const history = data.history.flatMap(day => Object.values(day.ratings))
  assert.equal(history.reduce((sum, n) => sum + n, 0), answered)
  assert.equal(data.history.length, 28)
  assert.equal(data.schedule.length, 7)
  console.log('PASS ' + answered + ' FSRS ratings reconciled in 28 local days')
}

async function overview() {
  await page(3, 'vocab')
  await waitFor('[aria-label="词云视图"]')
  win.setSize(930, 832)
  await click('[aria-label="词云视图"]')
  await waitFor('[data-cloud-entry]')
  await capture('cloud', 930, 832)
  const visualIds = await run(() => [...document.querySelectorAll('[data-cloud-entry], [data-cloud-fallback]')]
    .map(el => el.dataset.cloudEntry || el.dataset.cloudFallback))
  assert.equal(visualIds.length, 31)
  assert.equal(new Set(visualIds).size, 31)
  await click('[aria-label="分组视图"]')
  await waitFor('[data-group-word]')
  await capture('groups', 930, 832)
  assert.equal(await run(() => document.querySelectorAll('[data-group-word]').length), 31)
  await click('[aria-label="列表视图"]')
  await waitFor('[aria-controls^="vocab-detail-"]')
  await page(4, 'study')
  await waitFor('[aria-label="每日记录"]')
  await capture('study', 1024, 864)
  for (const [selector, label] of [
    ['[aria-label="未来七天到期词数"] button:enabled', '复习安排'],
    ['button[aria-label^="查看当天自评"]', '自评记录'],
    ['button[aria-label^="查看当天新增词"]', '新增词']
  ]) {
    const count = await run(selector => Number(document.querySelector(selector).innerText.match(/\d+/)[0]), selector)
    await click(selector)
    await waitFor('[aria-label="学习明细"] li')
    assert.equal(await run(() => document.querySelectorAll('[aria-label="学习明细"] li').length), count)
    assert.ok(await run(label => document.querySelector('[role=dialog]').innerText.includes(label), label))
    assert.ok(await run(() => !document.querySelector('[role=dialog]').innerText.includes('仅保留文本')))
    if (label === '自评记录') await capture('study-records', 380, 590)
    await button('关闭')
    await until(() => run(() => !document.querySelector('[role=dialog]')), 'close ' + label)
  }
  await click('[aria-label="前七天"]')
  await button('新增词')
  await click('[aria-label="每日记录"] button:nth-child(4)')
  assert.equal(await run(() => document.querySelector('[aria-label="每日记录"] button:nth-child(4)').ariaPressed), 'true')
  await click('[aria-label="后七天"]')
  await click('[title="切换深浅色"]')
  await until(() => run(() => document.documentElement.classList.contains('dark')), 'dark mode')
  await capture('study-dark', 480, 684)
  await capture('study-narrow', 340, 420)
  const stage = await run(() => document.querySelector('button[data-learning-stage]:enabled').dataset.learningStage)
  await click('button[data-learning-stage="' + stage + '"]')
  await waitFor('main[data-view="vocab"]')
  await waitFor('[aria-controls^="vocab-detail-"]')
  await capture('stage', 480, 684)
  await click('[aria-controls^="vocab-detail-"]')
  await until(() => run(() => document.body.innerText.includes('仅保留文本')), 'dictionary text')
  assert.equal(await run(() => document.querySelectorAll('main img, main a[href^="https://example.invalid"]').length), 0)
  await page(4, 'study')
  await waitFor('[aria-label="每日记录"]')
  await button('开始自测')
  await waitFor('main[data-view="vocab"]')
  await capture('practice', 480, 684)
  console.log('PASS local schedule, reviews and additions reconcile to visible charts, stage navigation, Markdown isolation and review')
}

async function main() {
  require(path.join(root, 'out/main/index.js'))
  await until(() => { win = BrowserWindow.getAllWindows()[0]; return win && !win.webContents.isLoading() }, 'app')
  await reading()
  assert.equal(app.getPath('userData'), profile)
  assert.equal(app.getPath('sessionData'), profile)
  assert.equal(await run(() => window.api.preview), false)
  assert.equal(await run(() => document.querySelector('header.drag').innerText.includes('预览')), false)
  await migration()
  await practice()
  await overview()
  await settings()
  assert.equal(modelRequests.length, 0)
  console.log('PASS workspace with no model calls')
}
main().catch(async error => {
  console.error(error)
  if (win && !win.isDestroyed()) {
    fs.writeFileSync(path.join(qa, 'failure.png'), (await win.webContents.capturePage()).toPNG())
    console.error(await run(() => document.body.innerText.slice(0, 420)))
  }
  process.exitCode = 1
}).finally(() => {
  app.once('quit', () => process.exit(process.exitCode || 0))
  app.quit()
})
