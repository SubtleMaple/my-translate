// Exercise Chromium's actual Tab order, dialog focus trap and native scrolling.
// Synthetic fixtures go through the regular IPC, model adapter and v1 importer.
const { app, BrowserWindow, net } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'my-translate-keyboard-'))
process.env.MY_TRANSLATE_USER_DATA = profile
delete process.env.ELECTRON_RENDERER_URL
app.setPath('userData', profile)
app.setAppPath(path.resolve(__dirname, '..'))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  llm: { type: 'openai', openai: { baseURL: 'https://example.invalid/v1', model: 'test', apiKey: 'mock-key' } }
}))
let requests = 0
net.fetch = async (_url, options) => {
  requests++
  assert.equal(JSON.parse(options.body).stream, true)
  const body = JSON.stringify({ choices: [{ delta: { content: '海边的长句。'.repeat(200) } }] })
  return new Response('data: ' + body + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

let win
const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate, label) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    if (await predicate()) return
    await pause(45)
  }
  throw Error('Timeout: ' + label)
}

const find = selector => until(() => run(s => !!document.querySelector(s), selector), selector)
const label = text => '[aria-label="' + text + '"]'
const focused = selector => run(s => document.activeElement.matches(s), selector)
const focus = selector => run(s => document.querySelector(s).focus(), selector)
const button = text => run(text => {
  const button = [...document.querySelectorAll('button:enabled')].find(el => el.textContent.trim() === text)
  if (!button) throw Error('Missing button ' + text)
  button.focus()
  button.click()
}, text)
async function key(keyCode, modifiers = []) {
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers })
  await pause(60)
}

async function tabTo(selector) {
  await find(selector)
  for (let i = 0; i < 6; i++) {
    await key('Tab')
    if (await focused(selector)) return
  }
  throw Error('Cannot Tab to ' + selector + ', focused ' + await run(() => document.activeElement.outerHTML.slice(0, 100)))
}

async function scroll(selector) {
  assert.ok(await focused(selector), 'Expected focus on ' + selector)
  const state = await run(() => {
    const element = document.activeElement
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + 8, rect.top + 5)
    if (!element.contains(hit)) return { hiddenAt: rect.top, coveredBy: hit?.outerHTML.slice(0, 120) }
    return {
      ring: element.matches(':focus-visible') && getComputedStyle(element).boxShadow !== 'none',
      tabIndex: element.tabIndex
    }
  })
  assert.deepEqual(state, { ring: true, tabIndex: 0 }, selector)
  await key('PageDown')
  await until(() => run(s => document.querySelector(s).scrollTop > 40, selector), 'PageDown ' + selector)
  await pause(200)
  await key('Home')
  await until(() => run(s => document.querySelector(s).scrollTop === 0, selector), 'Home ' + selector)
}

async function seed() {
  const inserted = await run(async () => {
    const now = Date.now()
    const entries = Array.from({ length: 54 }, (_, i) => {
      const long = i === 53
      const word = long ? 'harbor' : 'study' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)
      const context = word + ' ' + 'The harbor was quiet. '.repeat(65)
      return {
        id: i + 1, word, brief: '释义', phonetic: '', pos: '', status: 'ready', count: 1, note: '', failReason: '',
        createdAt: now, updatedAt: now, contextSentence: long ? context : '',
        detail: long ? '## First\n\n' + 'A paragraph about a quiet harbor.\n'.repeat(500) : 'short',
        sources: long ? Array.from({ length: 7 }, (_, j) => ({
          original: word, word, explanation: '来源 ' + (j + 1), context: j === 1 ? word : context,
          selection: { start: 0, end: word.length }
        })) : []
      }
    })
    const text = JSON.stringify({
      schemaVersion: 1, application: { name: 'My Translate' }, timestampUnit: 'unix-milliseconds',
      selectionOffsets: { unit: 'UTF-16 code units', startInclusive: true, endExclusive: true },
      entryCount: entries.length, entries
    })
    let token, offset = 0
    while (offset < text.length) {
      const part = text.slice(offset, offset + 32_768)
      const receipt = await window.api.stageVocabImport({ token, offset, text: part, final: offset + part.length === text.length })
      token = receipt.token
      offset = receipt.offset
    }
    return (await window.api.finishVocabImport(token, true)).inserted
  })
  assert.equal(inserted, 54)
}

async function translation() {
  await button('试读本地例句')
  const output = label('译文正文')
  await find(output)
  assert.equal(await run(s => document.querySelector(s).tabIndex, output), -1)
  await button('翻译')
  await until(() => run(s => document.querySelector(s)?.tabIndex === 0, output), 'long translation')
  await focus(label('复制译文'))
  await tabTo(output)
  await scroll(output)
}

async function vocabulary() {
  await button('生词本')
  const word = '[data-word-toggle][aria-label^="harbor，"]'
  await find(word)
  await run(s => document.querySelector(s).click(), word)
  await find(label('词条原句'))
  await focus(word)
  await tabTo(label('词条原句'))
  await scroll(label('词条原句'))
  await run(() => { document.querySelector('details').open = true })
  const sources = label('摘录来源列表')
  await find('details mark')
  await focus('details summary')
  await tabTo(sources)
  await scroll(sources)
  await tabTo(label('第 1 处原文'))
  await scroll(label('第 1 处原文'))
  await key('Tab')
  assert.ok(await focused(label('第 3 处原文')), 'Skip the short second passage')
  await button('下一组')
  await until(() => focused(sources), 'focus after source page change')
  assert.equal(await run(s => document.querySelector(s).scrollTop, sources), 0)
  await find(label('第 7 处原文'))
  const definition = label('释义正文')
  await focus('details summary')
  await tabTo(definition)
  await scroll(definition)
  await button('下一段')
  await until(() => focused(definition), 'focus after definition page change')
  assert.equal(await run(s => document.querySelector(s).scrollTop, definition), 0)
}

async function study() {
  await button('学习')
  const trigger = label('查看当天新增词 54 个')
  const records = label('学习明细')
  await find(trigger)
  await run(s => { const b = document.querySelector(s); b.focus(); b.click() }, trigger)
  await find(records + ' li')
  await focus('[role="dialog"] > button')
  await tabTo(records)
  await scroll(records)
  await run(() => { window.__records = document.activeElement })
  await key('End')
  await until(() => run(() => {
    const el = window.__records
    return el.scrollTop + el.clientHeight >= el.scrollHeight - 1
  }), 'last row on first page')
  await tabTo(label('明细下一页'))
  await key('Space')
  await until(() => run(() => window.__records.querySelectorAll('li').length === 24), 'second page')
  assert.ok(await run(() => document.activeElement === window.__records && window.__records.scrollTop === 0))
  await scroll(records)
  await key('Escape')
  await until(() => focused(trigger), 'return focus to chart trigger')
}

async function main() {
  require('../out/main/index.js')
  await until(() => {
    win = BrowserWindow.getAllWindows()[0]
    return win && !win.webContents.isLoading()
  }, 'application startup')
  await find('#source-text')
  win.setSize(340, 420)
  win.focus()
  win.webContents.focus()
  await until(() => run(() => innerWidth === 340 && innerHeight === 420 && document.hasFocus()), 'small window')
  await translation()
  await seed()
  await vocabulary()
  await study()
  assert.equal(requests, 1)
  console.log('PASS keyboard scrolling at 340×420, nested passages, 54 study records, paging and dialog focus')
}
main().catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => {
  app.once('quit', () => process.exit(process.exitCode || 0))
  app.quit()
})
