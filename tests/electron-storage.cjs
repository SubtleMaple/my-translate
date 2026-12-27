// Run with Node after a production build. Each phase gets a fresh Electron
// process, while only these synthetic data files survive across the phases.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const repo = path.resolve(__dirname, '..')
const prefix = 'my-translate-storage-e2e-'
const keys = { openai: 'synthetic-openai-token', anthropic: 'synthetic-anthropic-token' }

async function run() {
  const entry = path.resolve(repo, process.argv[2] || 'out', 'main/index.js')
  assert.ok(entry.startsWith(repo + path.sep) && fs.existsSync(entry), 'Build the application before this test')
  const temp = fs.realpathSync(os.tmpdir())
  const profile = fs.mkdtempSync(path.join(temp, prefix))
  const settings = path.join(profile, 'settings.json')
  const database = path.join(profile, 'my-translate.db')
  const SQL = await require('sql.js')({ wasmBinary: fs.readFileSync(path.join(repo, 'node_modules/sql.js/dist/sql-wasm.wasm')) })
  const phase = (name, directory = profile) => {
    const env = { ...process.env, MY_TRANSLATE_USER_DATA: directory, STORAGE_TEST_ENTRY: entry, STORAGE_TEST_PHASE: name }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const result = spawnSync(require('electron'), [__filename], { env, encoding: 'utf8', windowsHide: true, timeout: 40_000 })
    if (result.error) throw result.error
    assert.equal(result.status, 0, name + '\n' + result.stdout + '\n' + result.stderr)
    assert.ok(fs.existsSync(path.join(directory, name + '.passed')), name + ' did not complete')
    console.log('✓', name)
  }
  const mode = () => {
    const db = new SQL.Database(fs.readFileSync(database))
    try {
      assert.equal(db.exec('PRAGMA integrity_check')[0].values[0][0], 'ok')
      return JSON.parse(db.exec('SELECT payload FROM recommendation_state WHERE id=1')[0].values[0][0]).corpusMode
    } finally { db.close() }
  }

  fs.writeFileSync(settings, JSON.stringify({
    llm: { openai: { apiKey: keys.openai }, anthropic: { apiKey: keys.anthropic } }
  }))
  phase('migrate-and-quit')
  const body = fs.readFileSync(settings, 'utf8')
  assert.doesNotMatch(body, /synthetic-/)
  assert.equal(JSON.parse(body).ui.palette, 'iris')
  assert.equal(mode(), 'ai')
  phase('restart-and-retry')
  assert.equal(mode(), 'local')

  if (process.platform === 'win32') {
    const original = new SQL.Database(fs.readFileSync(database))
    for (const word of ['bridge', 'harbor']) {
      original.run(`INSERT INTO vocabulary(word,word_lower,brief,detail,note,status,created_at,updated_at,count)
        VALUES(?,?,?,?,?,'ready',?,?,?)`, [word, word, '释义', '正文', '备份里的备注', Date.now(), Date.now(), 7])
    }
    fs.writeFileSync(database, original.export())
    original.close()
    phase('seed-history')
    assert.equal(mode(), 'ai')
    const backup = fs.readFileSync(database)
    const target = path.join(profile, 'My Translate Preview')
    const transfer = (file, expected) => {
      const child = spawnSync('pwsh', ['-NoProfile', '-File', path.join(repo, 'scripts/initialize-preview.ps1'), '-BackupFile', file],
        { env: { ...process.env, APPDATA: profile }, windowsHide: true, encoding: 'utf8', timeout: 20_000 })
      if (child.error) throw child.error
      assert.equal(child.status, expected ? 0 : 1, child.stderr)
    }
    const invalidDir = fs.mkdtempSync(path.join(profile, 'invalid-'))
    const candidate = path.join(invalidDir, 'my-translate.db')
    const originalDir = path.join(profile, 'My Translate')
    fs.mkdirSync(originalDir)
    const originalLocation = path.join(originalDir, 'my-translate.db')
    fs.writeFileSync(originalLocation, backup)
    transfer(originalLocation, false)
    assert.ok(!fs.existsSync(target))
    assert.deepEqual(fs.readFileSync(originalLocation), backup)
    const future = Buffer.from(backup)
    future.writeUInt32BE(999, 60)
    // A damaged interior page can retain an intact header, file size and v5 version.
    const corrupt = Buffer.from(backup)
    const pageSize = backup.readUInt16BE(16) === 1 ? 65536 : backup.readUInt16BE(16)
    corrupt.fill(0, pageSize, pageSize * 2)
    // sql.js can mutate the supplied bytes while editing the synthetic database.
    const incomplete = new SQL.Database(Uint8Array.from(backup))
    incomplete.run('DROP TABLE review_sessions')
    const missingTable = incomplete.export()
    incomplete.close()
    for (const bytes of [Buffer.from('bad backup'), backup.subarray(0, backup.length - 1), future, corrupt, missingTable]) {
      fs.writeFileSync(candidate, bytes)
      transfer(candidate, false)
      assert.ok(!fs.existsSync(target))
      assert.ok(!fs.readdirSync(profile).some(name => name.startsWith('My Translate Preview.initialize-')))
    }
    fs.writeFileSync(candidate, backup)
    fs.writeFileSync(candidate + '-wal', 'unfinished')
    transfer(candidate, false)
    assert.ok(!fs.existsSync(target))
    transfer(database, true)
    assert.deepEqual(fs.readdirSync(target), ['my-translate.db'])
    assert.deepEqual(fs.readFileSync(path.join(target, 'my-translate.db')), backup)
    phase('verify-preview-copy', target)
    const restored = fs.readFileSync(path.join(target, 'my-translate.db'))
    transfer(database, false)
    assert.deepEqual(fs.readFileSync(path.join(target, 'my-translate.db')), restored)
    assert.deepEqual(fs.readFileSync(database), backup)
    console.log('✓ isolated v5 copy, integrity guards, preserved review log and no overwrite')
  }

  const db = new SQL.Database(fs.readFileSync(database))
  db.run('PRAGMA user_version = 999')
  const future = Buffer.from(db.export())
  db.close()
  fs.writeFileSync(database, future)
  phase('newer-database')
  assert.deepEqual(fs.readFileSync(database), future)
  fs.writeFileSync(database, '')
  phase('empty-database')
  assert.equal(fs.statSync(database).size, 0)
  const invalid = { ...JSON.parse(body), protectedKeys: { version: 1, data: 'AA==' } }
  fs.writeFileSync(settings, JSON.stringify(invalid))
  phase('unreadable-keys')
  assert.equal(fs.readFileSync(settings, 'utf8'), JSON.stringify(invalid))

  assert.equal(path.dirname(fs.realpathSync(profile)), temp)
  assert.ok(path.basename(profile).startsWith(prefix))
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}

function child() {
  const { app, dialog, net, safeStorage } = require('electron')
  const phase = process.env.STORAGE_TEST_PHASE
  const profile = fs.realpathSync(process.env.MY_TRANSLATE_USER_DATA)
  const testRoot = phase === 'verify-preview-copy' ? path.dirname(profile) : profile
  if (testRoot !== profile) assert.equal(path.basename(profile), 'My Translate Preview')
  assert.equal(path.dirname(testRoot), fs.realpathSync(os.tmpdir()))
  assert.ok(path.basename(testRoot).startsWith(prefix))
  app.setPath('userData', profile)
  app.setAppPath(repo)
  const fail = error => {
    console.error(error)
    app.exit(1)
  }
  process.on('uncaughtException', fail)
  process.on('unhandledRejection', fail)
  const timeout = setTimeout(() => fail(Error('Timed out in ' + phase)), 25_000)
  const passed = () => fs.writeFileSync(path.join(profile, phase + '.passed'), 'ok')
  app.once('quit', () => clearTimeout(timeout))

  const expected = {
    'newer-database': /词库版本较新/,
    'empty-database': /词库文件不完整/,
    'unreadable-keys': /密钥/
  }[phase]
  dialog.showErrorBox = (title, message) => {
    assert.ok(expected, title)
    assert.match(message, expected)
    passed()
  }
  let blocked = false
  dialog.showMessageBoxSync = options => {
    assert.equal(phase, 'restart-and-retry')
    assert.equal(blocked, false)
    assert.match(options.message, /词库保存失败/)
    assert.equal(options.cancelId, 0)
    assert.equal(options.defaultId, 0)
    blocked = true
    return 0
  }

  // Inspect synthetic credentials in the actual main process. Never issue a
  // request or make secrets available to renderer JavaScript.
  const calls = []
  net.fetch = async (_input, init) => {
    const headers = new Headers(init.headers)
    const type = headers.has('x-api-key') ? 'anthropic' : 'openai'
    assert.equal(headers.get('authorization'), 'Bearer ' + keys[type])
    if (type === 'anthropic') assert.equal(headers.get('x-api-key'), keys.anthropic)
    calls.push(type)
    return Response.json({ choices: [{ message: { content: 'ok' } }], content: [{ type: 'text', text: 'ok' }] })
  }

  app.on('browser-window-created', (_event, win) => {
    assert.ok(!expected, 'Failed initialization must not create an application window')
    win.show = () => {}
    win.webContents.once('did-finish-load', () => exercise(win).catch(fail))
  })

  async function exercise(win) {
    assert.equal(safeStorage.isEncryptionAvailable(), true)
    const invoke = (name, ...args) => win.webContents.executeJavaScript(
      'window.api[' + JSON.stringify(name) + '](...' + JSON.stringify(args) + ')'
    )
    const current = await invoke('getSettings')
    if (phase === 'seed-history' || phase === 'verify-preview-copy') {
      if (phase === 'seed-history') {
        await invoke('setCorpusMode', 'ai')
        const session = await invoke('startReview', { mode: 'smart', size: 2 })
        const command = { sessionId: session.id, questionId: session.question.id, revision: session.revision }
        await invoke('revealReview', command)
        const next = await invoke('rateReview', command, 3)
        assert.equal(next.status, 'active')
        fs.writeFileSync(path.join(profile, 'session.txt'), next.id)
      } else {
        for (const type of Object.keys(keys)) assert.equal(current.llm[type].hasApiKey, false)
        const view = await invoke('reviewOverview')
        assert.equal(view.eligible, 2)
        assert.equal(view.fresh, 1)
        assert.equal(view.active.id, fs.readFileSync(path.join(testRoot, 'session.txt'), 'utf8'))
        assert.equal((await invoke('getRecommendations', { allowGenerate: false })).corpusMode, 'ai')
        const study = await invoke('studySnapshot')
        assert.equal(study.history.reduce((n, day) => n + day.ratings[3], 0), 1)
        const words = await invoke('listVocab', {})
        assert.equal(words.length, 2)
        assert.ok(words.every(word => word.note === '备份里的备注' && word.count === 7))
        assert.equal(calls.length, 0)
      }
      app.once('quit', passed)
      app.quit()
      return
    }
    for (const type of Object.keys(keys)) {
      assert.equal(current.llm[type].hasApiKey, true)
      assert.ok(!('apiKey' in current.llm[type]))
    }
    await assert.rejects(invoke('setSettings', { llm: { openai: { baseURL: 'https://other.invalid/v1' } } }))
    if (phase === 'migrate-and-quit') {
      await invoke('setSettings', { ui: { palette: 'iris' } })
      await invoke('setCorpusMode', 'ai')
    } else {
      assert.equal(current.ui.palette, 'iris')
      assert.equal((await invoke('getRecommendations', { allowGenerate: false })).corpusMode, 'ai')
      for (const type of Object.keys(keys)) {
        const saved = await invoke('setSettings', { llm: { type } })
        assert.doesNotMatch(JSON.stringify(saved), /synthetic-/)
        assert.equal((await invoke('testConnection')).ok, true)
      }
      assert.deepEqual(calls, ['openai', 'anthropic'])
      const file = path.join(profile, 'my-translate.db')
      fs.renameSync(file, file + '.saved')
      fs.mkdirSync(file)
      await invoke('setCorpusMode', 'local')
      app.quit()
      assert.equal(blocked, true)
      assert.equal(win.isDestroyed(), false)
      fs.rmdirSync(file)
      fs.renameSync(file + '.saved', file)
    }
    app.once('quit', passed)
    app.quit()
  }
  require(process.env.STORAGE_TEST_ENTRY)
}

if (process.versions.electron) child()
else run().catch(error => { console.error(error); process.exitCode = 1 })
