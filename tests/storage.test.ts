import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import initSqlJs from 'sql.js'

import * as mobile from '../src/android/database'
import { encodeBytes } from '../src/android/native'
import { dbPath, getDb, initDatabase } from '../src/main/db/database'
import { markDirty, flushDatabase } from '../src/main/db/persist'
import { createDesktopSettings } from '../src/main/settings'
import { deferredSave, readOptionalFile, replaceFile, setStorageFailureListener } from '../src/main/storage'
import { DATABASE_VERSION, getUserVersion, migrate, openVocabulary } from '../src/shared/databaseSchema'
import { parseSettingsPatch, readSettingsFile } from '../src/shared/settings'
import { DEFAULT_SETTINGS } from '../src/shared/types'

const wasmBinary = readFileSync('node_modules/sql.js/dist/sql-wasm.wasm')
const sql = initSqlJs({ wasmBinary })
const profile = mkdtempSync(join(tmpdir(), 'my-translate-storage-'))
process.env.MY_TRANSLATE_TEST_PROFILE = profile

test('配置命令严格校验，旧显示偏好逐字段回退，危险或额外属性不会写入', () => {
  const valid = {
    ui: { palette: 'iris' },
    window: { opacity: 0.5, bounds: { width: 320, height: 140, x: -10, y: 10 } },
    llm: { type: 'anthropic', anthropic: { thinking: 'off', apiKey: '' } },
    vocab: { sortBy: 'risk', view: 'groups', cloudMetric: 'weakness' }
  }
  assert.deepEqual(parseSettingsPatch(valid), valid)
  assert.deepEqual(parseSettingsPatch({ window: { bounds: null } }), { window: { bounds: null } })
  for (const input of [
    null, 0, [], new Date(), { llm: null }, { llm: { type: 'other' } },
    { ui: { palette: 'invalid' } }, { ui: { minimal: 'true' } }, { vocab: { view: [] } },
    { window: { opacity: NaN } }, { window: { opacity: 1.01 } }, { window: { opacity: 0.49 } },
    { window: { bounds: { width: 100 } } }, { window: { bounds: { width: -1, height: 1, x: 0, y: 0 } } },
    { llm: { openai: { apiKey: 'test\r\ninvalid' } } }, { llm: { anthropic: { model: 'x'.repeat(1025) } } },
    JSON.parse('{"__proto__":{"polluted":true}}'), { ui: { theme: 'dark', constructor: 1 } }
  ]) assert.throws(() => parseSettingsPatch(input))
  const legacy = readSettingsFile(JSON.parse('{"__proto__":{"polluted":true},"ui":{"palette":"iris","theme":false},"window":{"opacity":0}}'))
  assert.equal(legacy.ui.palette, 'iris')
  assert.equal(legacy.ui.theme, 'system')
  assert.equal(legacy.window.opacity, 1)
  assert.equal(({} as any).polluted, undefined)
  assert.throws(() => readSettingsFile({ llm: { openai: { baseURL: null, apiKey: 'test' } } }))
  assert.throws(() => readSettingsFile({ llm: { apiKey: 'test', openai: {} } }))
})

function fakeProfile(data: string | null) {
  const secrets = new Map<string, string>()
  const state = { contents: data, available: true, failWrite: false }
  const file = {
    read: () => state.contents,
    write: (value: string) => {
      if (state.failWrite) throw Error('synthetic write failure')
      state.contents = value
    }
  }
  const vault = {
    isEncryptionAvailable: () => state.available,
    encryptString: (value: string) => {
      const id = String(secrets.size + 1)
      secrets.set(id, value)
      return Buffer.from(id)
    },
    decryptString: (bytes: Buffer) => {
      const secret = secrets.get(bytes.toString())
      if (!secret) throw Error('unknown test token')
      return secret
    }
  }
  return { state, open: () => createDesktopSettings(file, vault) }
}

test('Windows 旧版平铺及双协议配置原子迁移，重读可用，更新一端不会覆盖另一端', () => {
  const flat = { baseURL: 'https://example.invalid/v1', apiKey: 'synthetic-A', model: 'example' }
  for (const llm of [flat, { type: 'anthropic', openai: flat, anthropic: { apiKey: 'synthetic-B' } }]) {
    const { state, open } = fakeProfile(JSON.stringify({ llm, ui: { theme: 'light' } }))
    const initial = open().loadSettings()
    assert.equal(initial.llm.openai.apiKey, 'synthetic-A')
    assert.equal(initial.llm.anthropic.apiKey, 'type' in llm ? 'synthetic-B' : '')
    assert.doesNotMatch(state.contents!, /synthetic-/)
    const store = open()
    assert.deepEqual(store.loadSettings(), initial)
    store.updateSettings({ ui: { theme: 'dark' } })
    store.updateSettings({ llm: { openai: { apiKey: 'synthetic-C' } } })
    assert.doesNotMatch(state.contents!, /synthetic-/)
    const saved = open().loadSettings()
    assert.equal(saved.ui.theme, 'dark')
    assert.equal(saved.llm.openai.apiKey, 'synthetic-C')
    assert.equal(saved.llm.anthropic.apiKey, initial.llm.anthropic.apiKey)
    store.updateSettings({ llm: { openai: { apiKey: '' }, anthropic: { apiKey: '' } } })
    assert.equal(open().loadSettings().llm.openai.apiKey, '')
    assert.equal(JSON.parse(state.contents!).protectedKeys, undefined)
  }
})

test('Windows 加解密、配置损坏和保存失败不回退明文，不覆盖磁盘或错误更新缓存', () => {
  const legacy = JSON.stringify({ llm: { apiKey: 'synthetic-secret' } })
  const { state, open } = fakeProfile(legacy)
  state.available = false
  assert.throws(() => open().loadSettings(), /密钥/)
  assert.equal(state.contents, legacy)
  state.available = true
  state.failWrite = true
  const store = open()
  assert.throws(() => store.loadSettings(), /保存/)
  assert.equal(state.contents, legacy)
  state.failWrite = false
  const loaded = store.loadSettings()
  const saved = state.contents!
  state.failWrite = true
  assert.throws(() => store.updateSettings({ llm: { openai: { apiKey: 'synthetic-new' } } }), /保存/)
  assert.equal(store.loadSettings(), loaded)
  store.updateSettings({ ui: { palette: 'amber' } })
  assert.throws(() => store.flushSettings(), /保存/)
  assert.equal(state.contents, saved)
  state.failWrite = false
  store.flushSettings()
  assert.equal(open().loadSettings().ui.palette, 'amber')
  const changedEndpoint = JSON.parse(saved)
  changedEndpoint.llm.openai.baseURL = 'https://other.invalid/v1'
  for (const bad of [
    'synthetic-secret', 'null', JSON.stringify(changedEndpoint),
    JSON.stringify({ ...JSON.parse(saved), protectedKeys: { version: 1, data: 'not-base64' } }),
    JSON.stringify({ ...JSON.parse(saved), protectedKeys: { version: 2, data: 'WA==' } })
  ]) {
    state.contents = bad
    assert.throws(() => open().loadSettings(), err => err instanceof Error && !err.message.includes('synthetic-secret'))
    assert.equal(state.contents, bad)
  }
  state.contents = saved
  state.available = false
  assert.throws(() => open().loadSettings(), /密钥/)
  assert.equal(state.contents, saved)
  assert.deepEqual(fakeProfile(null).open().loadSettings(), DEFAULT_SETTINGS)
})

test('多级迁移在同一事务，DDL 冲突或缺少必需列时版本和表一起回滚', async () => {
  const SQL = await sql
  for (const conflict of ['', 'CREATE TABLE review_cards (entry_id INTEGER)']) {
    const db = new SQL.Database()
    db.run('PRAGMA user_version = 3; CREATE TABLE vocabulary (id INTEGER);' + conflict)
    assert.throws(() => migrate(db))
    assert.equal(getUserVersion(db), 3)
    assert.equal(db.exec("SELECT name FROM sqlite_master WHERE name LIKE 'recommendation_%'").length, 0)
    db.close()
  }
})

test('Windows 新版本、损坏、无版本和缺少表的库均拒绝启动，原文件逐字节保留', async () => {
  const SQL = await sql
  const { db } = openVocabulary(SQL, null)
  const failures = [new Uint8Array(), new Uint8Array(101), Buffer.from('bad database')]
  for (const version of [DATABASE_VERSION + 1, -1, 0]) {
    db.run('PRAGMA user_version = ' + version)
    failures.push(db.export())
  }
  db.run('PRAGMA user_version = ' + DATABASE_VERSION + '; DROP TABLE review_events')
  failures.push(db.export())
  db.close()
  for (const bytes of failures) {
    writeFileSync(dbPath(), bytes)
    await assert.rejects(initDatabase())
    assert.throws(() => getDb(), /尚未初始化/)
    assert.deepEqual(readFileSync(dbPath()), Buffer.from(bytes))
    assert.deepEqual(readdirSync(profile), ['my-translate.db'])
  }
})

test('Android 同一版本边界，空文件与迁移落盘失败不发布新句柄，当前版本只读不重写', async () => {
  let stored: string | null = ''
  let attempts = 0
  let reject = false
  globalThis.AndroidHost = {
    read: () => JSON.stringify({ value: stored }),
    write: (_name, value) => {
      attempts++
      if (reject) return JSON.stringify({ error: '测试写入失败' })
      stored = value
      return '{}'
    },
    sha256: () => '', post: () => {}, request: () => {}, cancel: () => {}, exportFile: () => {}
  }
  await assert.rejects(mobile.initDatabase(wasmBinary), /不完整/)
  assert.equal(stored, '')
  const { db } = openVocabulary(await sql, null)
  db.run('PRAGMA user_version = ' + (DATABASE_VERSION + 1))
  stored = encodeBytes(db.export())
  await assert.rejects(mobile.initDatabase(wasmBinary), /版本较新/)
  assert.equal(attempts, 0)
  db.run('DROP TABLE review_events; DROP TABLE review_cards; DROP TABLE review_sessions; PRAGMA user_version = 4')
  const legacy = encodeBytes(db.export())
  db.close()
  stored = legacy
  reject = true
  await assert.rejects(mobile.initDatabase(wasmBinary), /写入失败/)
  assert.throws(() => mobile.getDb(), /尚未初始化/)
  assert.equal(stored, legacy)
  reject = false
  await mobile.initDatabase(wasmBinary)
  assert.equal(getUserVersion(mobile.getDb()), DATABASE_VERSION)
  assert.equal(attempts, 2)
  reject = true
  await mobile.initDatabase(wasmBinary)
  assert.equal(attempts, 2)
  mobile.getDb().close()
})

test('Windows 真实文件替换失败保留原始快照和 dirty，解除阻塞后同一更改可重试重启', async () => {
  const SQL = await sql
  const original = openVocabulary(SQL, null).db
  const saved = original.export()
  original.close()
  writeFileSync(dbPath(), saved)
  assert.deepEqual(await initDatabase(), { needFlush: false })
  getDb().run("INSERT INTO vocabulary(word,word_lower,created_at,updated_at) VALUES ('proof','proof',1,1)")
  markDirty()
  const copy = join(profile, 'prior.db')
  renameSync(dbPath(), copy)
  mkdirSync(dbPath())
  assert.throws(() => flushDatabase(false, true), /保存/)
  assert.deepEqual(readFileSync(copy), Buffer.from(saved))
  assert.equal(getDb().exec('SELECT word FROM vocabulary')[0].values[0][0], 'proof')
  assert.deepEqual(readdirSync(profile).sort(), ['my-translate.db', 'prior.db'])
  assert.throws(() => readOptionalFile(dbPath()))
  rmdirSync(dbPath())
  renameSync(copy, dbPath())
  flushDatabase(false, true)
  await initDatabase()
  assert.equal(getDb().exec('SELECT word FROM vocabulary')[0].values[0][0], 'proof')
  getDb().close()
  const path = join(profile, 'optional.json')
  assert.equal(readOptionalFile(path), null)
  replaceFile(path, 'old')
  replaceFile(path, 'new')
  assert.equal(readOptionalFile(path)?.toString(), 'new')
})

test('Windows 后台写入失败仅提醒一次，重试成功后下一次故障仍会通知', () => {
  const messages: string[] = []
  let blocked = true
  let writes = 0
  setStorageFailureListener(message => messages.push(message))
  const task = deferredSave(300, () => {
    writes++
    if (blocked) throw Error('synthetic failure')
  }, 'unsaved')
  task.markDirty()
  task.flush(false, false)
  task.flush(false, false)
  assert.deepEqual(messages, ['unsaved'])
  blocked = false
  task.flush()
  task.flush()
  assert.equal(writes, 3)
  blocked = true
  task.flush(true, false)
  assert.deepEqual(messages, ['unsaved', 'unsaved'])
  task.clear()
})
