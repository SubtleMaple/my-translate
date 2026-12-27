// Even without an environment override, a development launch must never open
// a production database or reuse its browser session. All paths here are synthetic.
const { app, BrowserWindow, dialog, net } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'my-translate-profile-test-'))
const original = path.join(root, 'My Translate')
const development = path.join(root, 'My Translate Development')
fs.mkdirSync(original)
fs.writeFileSync(path.join(original, 'settings.json'), 'unreadable-placeholder')
fs.writeFileSync(path.join(original, 'my-translate.db'), 'untouched')
delete process.env.MY_TRANSLATE_USER_DATA
delete process.env.ELECTRON_RENDERER_URL
app.setPath('appData', root)
app.setPath('userData', original)
app.setPath('sessionData', original)
app.setAppPath(path.resolve(__dirname, '..'))
net.fetch = async () => { throw Error('Unexpected network request') }
dialog.showErrorBox = title => console.error('Unexpected startup dialog:', title)
let passed = false
let readyToShow = false
const watchdog = setTimeout(() => {
  console.error('Development profile did not finish painting and restoring within 30s')
  app.exit(1)
}, 30000)
app.on('browser-window-created', (_event, win) => {
  win.once('ready-to-show', () => { readyToShow = true })
})
app.once('quit', () => {
  clearTimeout(watchdog)
  assert.equal(fs.readFileSync(path.join(original, 'settings.json'), 'utf8'), 'unreadable-placeholder')
  assert.equal(fs.readFileSync(path.join(original, 'my-translate.db'), 'utf8'), 'untouched')
  if (!passed) process.exit(1)
})

async function scenario() {
  require('../out/main/index.js')
  assert.equal(app.getPath('userData'), development)
  assert.equal(app.getPath('sessionData'), development)
  const deadline = Date.now() + 18000
  while (Date.now() < deadline) {
    const win = BrowserWindow.getAllWindows()[0]
    if (readyToShow && win && !win.webContents.isLoading() && await win.webContents.executeJavaScript("!!document.querySelector('#source-text')")) {
      // The suite asks Windows to hide child processes. Check the compositor
      // and first paint independently of how the shell shows that window.
      const frame = await win.webContents.capturePage()
      assert.ok(!frame.isEmpty())
      assert.equal(await win.webContents.executeJavaScript('window.api.preview'), false)
      const db = fs.readFileSync(path.join(development, 'my-translate.db'))
      assert.equal(db.subarray(0, 15).toString(), 'SQLite format 3')
      assert.equal(fs.existsSync(path.join(root, 'My Translate Preview')), false)
      win.close()
      assert.equal(win.isDestroyed(), false)
      assert.equal(win.isVisible(), false)
      app.emit('second-instance', {}, [], original, {})
      assert.equal(BrowserWindow.getAllWindows().length, 1)
      assert.equal(win.isVisible(), true)
      await win.webContents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
      assert.ok(await win.webContents.executeJavaScript("!!document.querySelector('#source-text')"))
      passed = true
      console.log('PASS default profile isolation, first paint, close-to-tray and single-window recovery')
      return
    }
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  throw Error('Development profile startup timeout (ready-to-show=' + readyToShow + ')')
}

scenario().catch(error => console.error(error)).finally(() => app.quit())
