// Real preload, renderer, SQLite and IPC. Never open the user's local profile.
const { app, BrowserWindow } = require('electron')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const repo = path.resolve(__dirname, '..')
const profile = mkdtempSync(path.join(tmpdir(), 'opencode', 'vocab-navigation-'))
process.env.MY_TRANSLATE_USER_DATA = profile
app.setPath('userData', profile)
app.setAppPath(repo)

let win
const evaluate = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
async function until(predicate, label) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  throw Error('Timeout: ' + label)
}
const click = label => evaluate(label => {
  const button = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label && !el.disabled)
  if (!button) throw Error('Missing button: ' + label)
  button.click()
}, label)

async function main() {
  require(path.join(repo, 'out/main/index.js'))
  await until(() => {
    win = BrowserWindow.getAllWindows()[0]
    return win && !win.webContents.isLoading()
  }, 'window')
  await until(() => evaluate(() => !!document.querySelector('#source-text')), 'app')
  win.setSize(360, 530)

  const count = await evaluate(async () => {
    const entries = Array.from({ length: 161 }, (_, index) => {
      const word = 'sample' + String.fromCharCode(97 + Math.floor(index / 26), 97 + index % 26)
      const large = index === 80
      const sources = large ? Array.from({ length: 7 }, (_, i) => ({
        original: word, word, explanation: 'origin-' + i, context: word + ' ' + 'x'.repeat(95_000),
        selection: { start: 0, end: word.length }
      })) : []
      return {
        id: index + 1, word, brief: 'short', status: 'ready', sources, count: 1,
        note: large ? '  ' + '字'.repeat(100_001) + '\n  ' : 'note-' + index,
        detail: large ? '## FIRST\n\n' + 'a'.repeat(250_000) + '\n\nEND' : 'detail-' + index,
        phonetic: '', pos: '', contextSentence: '', failReason: '', createdAt: 1000 - index, updatedAt: 1000 - index
      }
    })
    const text = JSON.stringify({
      schemaVersion: 1, application: { name: 'My Translate' }, timestampUnit: 'unix-milliseconds',
      selectionOffsets: { unit: 'UTF-16 code units', startInclusive: true, endExclusive: true },
      entryCount: entries.length, entries
    })
    let offset = 0, token
    while (offset < text.length) {
      const next = Math.min(offset + 32_768, text.length)
      const receipt = await window.api.stageVocabImport({ token, offset, text: text.slice(offset, next), final: next === text.length })
      token = receipt.token
      offset = receipt.offset
    }
    return (await window.api.finishVocabImport(token, true)).inserted
  })
  assert.equal(count, 161)

  await click('生词本')
  const page = () => evaluate(() => [...document.querySelectorAll('[data-word-toggle]')].map(el => el.getAttribute('aria-controls')))
  await until(async () => (await page()).length === 80, 'first page')
  assert.equal((await page())[0], 'vocab-detail-1')
  await click('下一页')
  await until(async () => (await page())[0] === 'vocab-detail-81', 'second page')
  assert.equal((await page()).length, 80)
  const focused = await evaluate(() => {
    const first = document.querySelector('[data-word-toggle]')
    first.focus()
    first.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
    return document.activeElement.getAttribute('aria-controls')
  })
  assert.equal(focused, 'vocab-detail-82')
  await evaluate(() => {
    const buttons = document.querySelectorAll('[data-word-toggle]')
    buttons[0].click()
    buttons[1].click()
  })
  const note = () => evaluate(() => document.querySelector('textarea')?.value)
  await until(async () => (await note()) === 'note-81', 'open only latest selection')
  const edit = value => evaluate(value => {
    const el = document.querySelector('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  await edit('draft saved after navigation')
  const offset = await evaluate(() => {
    const container = document.querySelector('main[data-view="vocab"]').firstElementChild
    container.scrollTop = 450
    return container.scrollTop
  })
  assert.ok(offset > 300)
  await click('翻译')
  await until(() => evaluate(() => !!document.querySelector('#source-text')), 'leave collection')
  await click('生词本')
  await until(async () => (await note()) === 'draft saved after navigation', 'restore page and draft')
  assert.equal((await page())[0], 'vocab-detail-81')
  const restored = await evaluate(() => document.querySelector('main[data-view="vocab"]').firstElementChild.scrollTop)
  assert.ok(Math.abs(offset - restored) < 2, 'restore offset ' + offset + ' -> ' + restored)
  await evaluate(() => document.querySelector('textarea').dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true })))
  await until(() => evaluate(async () => (await window.api.getVocabViewEntry(82)).entry.note === 'draft saved after navigation'), 'keyboard save')

  await evaluate(() => document.querySelector('[data-word-toggle]').click())
  const legacy = '  ' + '字'.repeat(100_001) + '\n  '
  await until(async () => (await note()) === legacy, 'large entry loaded')
  assert.equal(await evaluate(() => document.querySelector('textarea').hasAttribute('maxlength')), false)
  await edit('before\0after')
  await click('保存备注')
  await until(() => evaluate(() => document.querySelector('#note-status-81')?.textContent.includes('NUL')), 'precise save failure')
  assert.equal(await note(), 'before\0after')
  await click('移除空字符')
  assert.equal(await note(), 'beforeafter')
  await click('还原')
  assert.ok((await note()) === legacy)
  const updated = legacy + '🍃\n  '
  await edit(updated)
  await click('保存备注')
  await until(() => evaluate(async value => (await window.api.getVocabViewEntry(81)).entry.note === value, updated), 'save long note')
  await until(async () => (await note()) === updated, 'keep surrounding whitespace')
  assert.ok(await evaluate(() => document.querySelector('.dictionary-prose').textContent.includes('FIRST')))
  await click('下一段')
  await until(() => evaluate(() => !document.querySelector('.dictionary-prose').textContent.includes('FIRST')), 'next definition section')
  assert.ok(await evaluate(() => document.querySelector('.dictionary-prose').textContent.length <= 12_000))
  await evaluate(() => { document.querySelector('details').open = true })
  await until(() => evaluate(() => document.querySelectorAll('details mark').length === 6), 'first six sources')
  await click('下一组')
  await until(() => evaluate(() => document.querySelectorAll('details mark').length === 1), 'last source')
  assert.ok(await evaluate(() => document.querySelector('details').textContent.includes('origin-6')))
  assert.equal(await evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await click('下一页')
  await until(async () => (await page()).length === 1, 'last page')
  assert.deepEqual(await page(), ['vocab-detail-161'])
  console.log(JSON.stringify({ profile, count, restored, checks: ['page bounds', 'keyboard', 'latest detail', 'draft', 'long note', 'NUL rejected', 'long Markdown', 'source groups'] }))
}

let finished = false
const watchdog = setTimeout(() => finish(Error('vocabulary navigation timeout')), 90000)
function finish(error) {
  if (finished) return
  finished = true
  clearTimeout(watchdog)
  if (error) console.error(profile, error)
  app.once('quit', () => process.exit(error ? 1 : 0))
  app.quit()
}
main().then(() => finish(), finish)
