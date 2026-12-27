// 在独立的 Electron 测试进程中从临时副本加载实际 ASAR 和资源，避免仓库 node_modules 掩盖漏包。
const { app, BrowserWindow, dialog, net } = require('electron')
const fs = require('original-fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

const base = path.resolve(__dirname, '..', process.argv[2] || 'release', 'win-unpacked/resources')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'my-translate-package-'))
const profile = path.join(root, 'profile')
const resources = path.join(root, 'resources')
const archive = path.join(resources, 'app.asar')
fs.mkdirSync(profile)
fs.mkdirSync(resources)
for (const file of ['app.asar', 'sql-wasm.wasm', 'icon.ico', 'tray.ico']) {
  fs.copyFileSync(path.join(base, file), path.join(resources, file))
}

process.env.MY_TRANSLATE_USER_DATA = path.join(root, 'must-not-be-used')
delete process.env.ELECTRON_RENDERER_URL
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setAppPath(archive)
const metadata = require(path.join(archive, 'package.json'))
app.setName(metadata.productName)
const preview = metadata.name === 'my-translate-preview'
Object.defineProperty(app, 'isPackaged', { value: true })
Object.defineProperty(process, 'resourcesPath', { value: resources })
net.fetch = async () => { throw Error('Unexpected network request') }

let passed = false
dialog.showErrorBox = title => console.error('Startup dialog:', title)
app.once('quit', () => process.exit(passed ? 0 : 1))

async function until(condition, label) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (await condition()) return
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  throw Error('Timeout waiting for ' + label)
}

async function check() {
  require(path.join(archive, 'out/main/index.js'))
  await until(() => {
    const win = BrowserWindow.getAllWindows()[0]
    return win && !win.webContents.isLoading() && win.webContents.getURL().includes('app.asar/out/renderer')
  }, 'packaged application')
  const win = BrowserWindow.getAllWindows()[0]
  const run = js => win.webContents.executeJavaScript(js, true)
  const prefs = win.webContents.getLastWebPreferences()
  assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration)
  assert.equal(app.getPath('userData'), profile)
  assert.equal(app.getPath('sessionData'), profile)
  assert.equal(fs.existsSync(process.env.MY_TRANSLATE_USER_DATA), false)
  await until(() => run("Boolean(document.querySelector('#source-text'))"), 'translator')
  assert.equal(await run("window.api.preview"), preview)
  assert.equal(await run("document.title.includes('预览版')"), preview)
  assert.equal(win.getTitle().includes('预览版'), preview)
  const screenshots = path.resolve(__dirname, '../docs/qa-reading-workspace')
  fs.mkdirSync(screenshots, { recursive: true })
  async function checkToolbar(mode, width, height) {
    win.setSize(width, height)
    await run('document.fonts.ready.then(() => true)')
    await new Promise(resolve => setTimeout(resolve, 200))
    const viewport = await run('[innerWidth, innerHeight]')
    assert.deepEqual(viewport, [width, height], mode + ' measured ' + viewport.join('×'))
    assert.equal(await run("document.querySelector('header.drag').innerText.includes('预览')"), preview)
    const fits = await run(`(() => {
      const header = document.querySelector('header.drag')
      const [brand, actions] = header.children
      return header.scrollWidth <= header.clientWidth &&
        brand.getBoundingClientRect().left + brand.scrollWidth <= actions.getBoundingClientRect().left + 1
    })()`)
    fs.writeFileSync(path.join(screenshots, 'packaged-' + mode + '.png'), (await win.webContents.capturePage()).toPNG())
    assert.ok(fits, mode + ' toolbar must fit beside the controls')
  }
  await checkToolbar('normal', 340, 420)
  await run(`document.querySelector('button[aria-label="极简模式"]').click()`)
  await until(() => run("Boolean(document.querySelector('#minimal-text'))"), 'compact translator')
  await checkToolbar('minimal', 260, 140)
  await run(`document.querySelector('button[aria-label="退出极简模式"]').click()`)
  await until(() => run("Boolean(document.querySelector('nav'))"), 'normal mode')
  const state = await run(`Promise.all([window.api.studySnapshot(),window.api.reviewOverview(),window.api.queryVocabView({})])`)
  assert.equal(state[0].eligible, 0)
  assert.equal(state[1].eligible, 0)
  assert.equal(state[2].entries.length, 0)
  assert.ok(fs.statSync(path.join(profile, 'my-translate.db')).size > 0)
  for (const name of Object.keys(require('../package.json').dependencies)) {
    const prefix = path.join(archive, 'node_modules', name) + path.sep
    assert.ok(Object.keys(require.cache).some(file => file.startsWith(prefix)), 'Missing external ' + name)
  }
  for (const [index, selector] of [
    [1, 'main[data-view="lookup"] input'],
    [2, 'main[data-view="vocab"] input'],
    [3, '[aria-label="每日记录"]'],
    [4, '#api-key']
  ]) {
    await run('document.querySelectorAll("nav button")[' + index + '].click()')
    await until(() => run('Boolean(document.querySelector(' + JSON.stringify(selector) + '))'), selector)
  }
  assert.ok(await run("document.querySelector('meta[http-equiv=Content-Security-Policy]').content.includes(\"connect-src 'none'\")"))
  passed = true
  console.log('PASS isolated ASAR startup, identity at both minimum sizes, sandbox, 5 views, 3 external modules and SQLite WASM')
}
check().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => app.quit())
