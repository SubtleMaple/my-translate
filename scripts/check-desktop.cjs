// Run every desktop scenario against the exact same production build.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const electron = require('electron')
const root = path.resolve(__dirname, '..')
const tests = path.join(root, 'tests')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL
delete env.MY_TRANSLATE_USER_DATA
fs.mkdirSync(path.join(os.tmpdir(), 'opencode'), { recursive: true })

const suites = fs.readdirSync(tests).filter(name => /^electron-[-a-z]+\.cjs$/.test(name)).sort()
if (!suites.length) throw Error('找不到桌面回归测试')
const failed = []
for (const file of suites) {
  const start = Date.now()
  const binary = file === 'electron-storage.cjs' ? process.execPath : electron
  const result = spawnSync(binary, [path.join(tests, file)], { cwd: root, env, stdio: 'inherit', windowsHide: true })
  const ok = !result.error && result.status === 0
  if (result.error) console.error(result.error.message)
  console.log('[desktop]', ok ? 'PASS' : 'FAIL', file, Date.now() - start, 'ms')
  if (!ok) failed.push(file)
}
console.log('[desktop]', (suites.length - failed.length) + '/' + suites.length, 'passed')
if (failed.length) {
  console.error('未通过的场景', failed.join(', '))
  process.exitCode = 1
}
