// Run after pnpm build with pnpm exec electron tests/electron-lookup-workspace.cjs.
// Everything stays in a temporary profile and the loopback model is synthetic.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const os = require('node:os')

const repo = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lookup-workspace-'))
process.env.MY_TRANSLATE_USER_DATA = profile
app.setPath('userData', profile)
app.setAppPath(repo)

let win
let details = 0
let releaseFirst
const waitForChange = new Promise(resolve => { releaseFirst = resolve })
const sentWithReplacement = []
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await sleep(60)
  }
  throw Error('Timed out waiting for ' + label)
}
const evaluate = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
const current = () => evaluate(() => window.api.getRecommendations({ allowGenerate: false }))
const words = () => evaluate(() => Array.from(document.querySelectorAll('[data-recommendation-word]'), e => e.dataset.recommendationWord))
const click = (label, modal = false) => evaluate((label, modal) => {
  const buttons = document.querySelectorAll(modal ? '[role="dialog"] button' : 'button')
  const target = [...buttons].find(button => button.getAttribute('aria-label') === label || button.textContent.trim() === label)
  if (!target || target.disabled) throw Error('Unavailable control ' + label)
  target.click()
}, label, modal)

const server = http.createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  const { messages } = JSON.parse(body)
  const system = messages[0].content
  const user = messages.find(m => m.role === 'user').content
  let result
  if (system.includes('recommendations-v1')) {
    const words = 'compile render deploy latency throughput interface protocol robust scalable constraint'.split(' ')
    result = { recommendations: words.map(word => ({
      word, lemma: word, forms: [], family: word, level: JSON.parse(user).targetLevel, topic: 'technology',
      pos: 'n.', meaning: '推荐目标义项', reason: '便于阅读技术材料。', utility: 4
    })) }
  } else if (system.includes('corpus-screen-v1')) {
    sentWithReplacement.push(request.headers.authorization === 'Bearer mock-replacement')
    if (sentWithReplacement.length === 1) await waitForChange
    const input = JSON.parse(user)
    result = { decisions: input.candidates.map(c => ({
      id: c.id, lemma: c.word, level: input.targetLevel, action: 'drop', reason: 'basic'
    })) }
  } else {
    if (++details === 1) {
      response.writeHead(503)
      response.end()
      return
    }
    result = {
      pos: 'n.', brief: user.includes('推荐义项') ? '推荐目标义项' : '普通义项',
      usage: '常见阅读表达。', examples: [{ en: 'An example.', zh: '一个例子。' }]
    }
  }
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }))
})

async function verifyLookup() {
  await click('查词')
  await until(() => evaluate(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'B1' && !b.disabled)), 'level chooser')
  await click('B1')
  await until(async () => (await words()).length === 3, 'recommendations')
  const first = await words()
  await click('查询推荐词 ' + first[0])
  await until(() => evaluate(() => document.querySelector('[role="alert"]')?.textContent.includes('503')), 'model failure')
  assert.equal(await evaluate(() => document.querySelector('[role="alert"]').textContent.includes('LlmError')), false)
  assert.equal((await current()).remainingCount, 10)
  await click('重试')
  await until(() => evaluate(() => document.querySelector('article')?.textContent.includes('推荐目标义项')), 'same sense after retry')
  assert.equal(details, 2)
  assert.equal((await current()).remainingCount, 9)
  await click('返回推荐')
  await until(async () => (await words())[0] === first[1], 'unread candidates')
  assert.deepEqual((await words()).slice(0, 2), first.slice(1))
  const selected = await evaluate(() => {
    const field = document.querySelector('[aria-label="查询英文单词"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'calculate')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true }))
    return document.activeElement === field && field.value.slice(field.selectionStart, field.selectionEnd)
  })
  assert.equal(selected, 'calculate')
  await evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  assert.equal(await evaluate(() => document.querySelector('[aria-label="查询英文单词"]').value), '')
}

async function verifyReview() {
  const sample = require('norvig-frequencies').slice(5100, 5350)
    .map(word => ({ word: word.toLowerCase(), count: 1 })).filter(item => /^[a-z]{3,32}$/.test(item.word))
  await evaluate(data => window.api.importCorpus(data, 'local'), sample)
  await click('翻译')
  await click('查词')
  await until(() => evaluate(() => {
    const preview = document.querySelector('[aria-label="预览语料词"]')
    return preview && !preview.textContent.includes('（0）') && !document.querySelector('[aria-label="更新推荐"]')?.disabled
  }), 'local candidates')
  await click('前往阅读语料')
  await click('预览语料词')
  await until(() => evaluate(() => !!document.querySelector('[role="dialog"] li')), 'preview list')
  await sleep(250)
  const layout = await evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const list = dialog.querySelector('ul').parentElement
    const fixed = [dialog, list, ...dialog.querySelectorAll('button, select, input')].filter(e => !e.closest('li'))
    return {
      rows: list.clientHeight / 48,
      overflow: fixed.filter(e => {
        const box = e.getBoundingClientRect()
        return box.left < 0 || box.right > innerWidth + 1 || box.top < 0 || box.bottom > innerHeight + 1 || e.scrollWidth > e.clientWidth + 1
      }).map(e => e.tagName)
    }
  })
  assert.deepEqual(layout.overflow, [])
  assert.ok(layout.rows >= 2)
  const all = await evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.startsWith('AI 精筛全部')).textContent)
  await click(all, true)
  await until(() => sentWithReplacement.length === 1, 'first batch')
  await evaluate(() => window.api.setSettings({ llm: { openai: { apiKey: 'mock-replacement' } } }))
  releaseFirst()
  await until(() => evaluate(() => document.querySelector('[role="dialog"]').innerText.includes('精筛已暂停')), 'paused after key change')
  const { corpusProgress } = await current()
  assert.equal(corpusProgress.done, 40)
  assert.ok(corpusProgress.total > 40)
  assert.deepEqual(sentWithReplacement, [false])
  await click('继续精筛', true)
  await until(async () => !(await current()).corpusProgress, 'manual continuation')
  assert.equal(sentWithReplacement.length, Math.ceil(corpusProgress.total / 40))
  assert.ok(sentWithReplacement.slice(1).every(Boolean))
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const provider = { baseURL: 'http://127.0.0.1:' + server.address().port + '/v1', apiKey: 'mock-initial', model: 'mock', thinking: 'off' }
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ llm: { type: 'openai', openai: provider } }))
  require(path.join(repo, 'out/main/index.js'))
  await until(() => { win = BrowserWindow.getAllWindows()[0]; return win && !win.webContents.isLoading() }, 'window')
  await until(() => evaluate(() => !!document.querySelector('#source-text')), 'startup')
  win.setSize(340, 420)
  await verifyLookup()
  await verifyReview()
  console.log('Lookup retry, keyboard, narrow preview and model revision checks passed.')
}

let code = 0
main().catch(error => { console.error(error); code = 1 }).finally(() => {
  releaseFirst()
  server.close()
  app.once('quit', () => process.exit(code))
  app.quit()
})
