// 只打开构建好的单文件，使用隔离的 Chromium 会话和合成数据，不依赖应用 out。
const { app, BrowserWindow, nativeTheme, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { setTimeout: delay } = require('node:timers/promises')

const html = path.resolve(__dirname, '../release/reading-workspace/tools/词库分卷.html')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'my-translate-vocab-tool-'))
process.env.MY_TRANSLATE_USER_DATA = profile
app.setPath('userData', profile)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('force-device-scale-factor', '1')
const downloads = [], errors = [], blocked = []
let win
const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)

async function until(condition, label) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (await condition()) return
    await delay(30)
  }
  throw Error('未看到' + label + '。' + errors.join(' '))
}
const contains = text => until(() => run(text => document.body.innerText.includes(text), text), text)
async function layout(width, height, theme, name) {
  nativeTheme.themeSource = theme
  win.setContentSize(width, height)
  await until(() => run((width, dark) => innerWidth === width && document.documentElement.classList.contains('dark') === dark,
    width, theme === 'dark'), theme + ' ' + width)
  await delay(260)
  const result = await run(() => {
    const root = document.documentElement
    return { fits: root.scrollWidth <= innerWidth, touch: [...document.querySelectorAll('button')].every(b => b.offsetHeight >= 44),
      scroll: getComputedStyle(document.body).overflowY !== 'hidden', private: !document.body.innerText.includes('private-marker') }
  })
  assert.deepEqual(result, { fits: true, touch: true, scroll: true, private: true })
  fs.writeFileSync(path.join(profile, name + '.png'), (await win.webContents.capturePage()).toPNG())
}

function select(mode) {
  const record = {
    id: 7, word: 'private-marker', contextSentence: 'private-marker', note: '🙂'.repeat(2200000),
    sources: [], createdAt: 1, updatedAt: 2, status: 'ready', count: 1, brief: '例子', detail: '<script>private-marker</script>',
    phonetic: '', pos: 'n.', failReason: '', settings: { apiKey: 'synthetic-only' }
  }
  const doc = {
    schemaVersion: 1, application: { name: 'My Translate', version: '0.2.0' }, entryCount: 2,
    timestampUnit: 'unix-milliseconds', exportedAt: '2026-01-02T03:04:05.006Z',
    selectionOffsets: { unit: 'UTF-16 code units', startInclusive: true, endExclusive: true },
    entries: [record, { ...record, id: 9, status: 'pending' }]
  }
  const transfer = new DataTransfer()
  transfer.items.add(new File([mode === 'bad' ? '{"private-marker": invalid}' : JSON.stringify(doc)],
    'private-marker.json', { type: 'application/json' }))
  if (mode === 'drop') {
    document.querySelector('section[aria-label="选择文件"]').dispatchEvent(new DragEvent('drop', {
      dataTransfer: transfer, bubbles: true, cancelable: true
    }))
  } else {
    const input = document.querySelector('input[type=file]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    if (mode === 'cancel') return Promise.resolve().then(() => {
      assertProgress()
      document.querySelector('button').click()
    })
  }
  function assertProgress() {
    if (!document.querySelector('progress')) throw Error('未出现可取消的进度')
  }
}

async function main() {
  const source = fs.readFileSync(html, 'utf8')
  assert.match(source, /default-src 'none'; connect-src 'none'/)
  assert.match(source, /script-src 'sha256-[^']+'; style-src 'sha256-[^']+'/)
  assert.doesNotMatch(source, /<script\s+src=|<link\s|unsafe-eval|unsafe-inline/)
  const isolated = session.fromPartition('vocab-tool')
  isolated.webRequest.onBeforeRequest((request, respond) => {
    const cancel = request.url !== pathToFileURL(html).href && !request.url.startsWith('blob:')
    if (cancel) blocked.push(request.resourceType)
    respond({ cancel })
  })
  isolated.on('will-download', (_event, item) => {
    const entry = { name: item.getFilename(), path: path.join(profile, 'part-' + downloads.length + '.json') }
    downloads.push(entry)
    item.setSavePath(entry.path)
    item.once('done', (_event, state) => { entry.state = state })
  })
  win = new BrowserWindow({
    show: false, frame: false, width: 850, height: 780,
    webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false }
  })
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 2) errors.push(message) })
  await win.loadFile(html)
  await contains('选择 JSON 词库')
  await layout(850, 780, 'light', 'desktop')
  await run(select, 'cancel')
  await contains('已取消')
  await run(select, 'bad')
  await contains('格式、版本')
  await layout(320, 720, 'dark', 'error')
  await run(select, 'drop')
  await contains('2 个词条，2 卷')
  await layout(340, 740, 'dark', 'parts')
  assert.equal(downloads.length, 0)
  for (let i = 0; i < 2; i++) {
    await run(i => document.querySelectorAll('button[aria-label^="下载第"]')[i].click(), i)
    await until(() => downloads[i]?.state, '下载完成')
    const item = downloads[i]
    assert.equal(item.state, 'completed')
    assert.equal(item.name, 'my-translate-v1-20260102-030405-00' + (i + 1) + '-of-002.json')
    const bytes = fs.readFileSync(item.path)
    assert.ok(bytes.byteLength <= 16 * 1024 * 1024)
    const doc = JSON.parse(bytes.toString('utf8'))
    assert.equal(doc.entryCount, 1)
    assert.equal(doc.entries[0].id, i ? 9 : 7)
    assert.ok(doc.entries[0].note === '🙂'.repeat(2200000))
    assert.ok(!bytes.includes('synthetic-only'))
    fs.unlinkSync(item.path)
  }
  await contains('已请求下载 2 / 2 卷')
  await run(() => [...document.querySelectorAll('button')].find(button => button.textContent === '清除结果').click())
  await contains('已清除')
  assert.equal(downloads.length, 2)
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  console.log('PASS 离线单文件、深浅色与窄屏、取消/错误重选、拖放、逐卷下载和读回。截图', profile)
}

app.whenReady().then(main).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
