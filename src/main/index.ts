import { app, dialog, net } from 'electron'

import { initDatabase } from './db/database'
import { flushDatabase } from './db/persist'
import { registerIpcHandlers } from './ipc'
import { configureIdentity } from './identity'
import { setFetchImpl } from './llm/client'
import { enqueueAllPending } from './services/vocabService'
import { flushSettings, loadSettings } from './settings'
import { setStorageFailureListener } from './storage'
import { createTray } from './tray'
import { createMainWindow, getMainWindow, saveBounds, setQuitting, showMainWindow } from './window'

configureIdentity()

let running = false

function saveChanges(): string[] {
  const failures: string[] = []
  // Failure in one file must not prevent an independent save of the other.
  try { flushDatabase(false, true) } catch { failures.push('词库') }
  try { flushSettings() } catch { failures.push('设置') }
  return failures
}

async function boot(): Promise<void> {
  setFetchImpl((input, init) =>
    net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1])
  )
  setStorageFailureListener(message => {
    dialog.showErrorBox('本地更改尚未保存', message + '\n应用会自动重试。')
  })

  let step = '设置'
  try {
    loadSettings()
    step = '词库'
    const { needFlush } = await initDatabase()
    if (needFlush) flushDatabase(true, true)
    step = '应用'
    registerIpcHandlers()
    createMainWindow()
    createTray()
    running = true
    enqueueAllPending()
  } catch (error) {
    // Avoid continuing with uninitialized storage or publishing a replacement
    // database when the original cannot be read, migrated or safely persisted.
    const detail = error instanceof Error && /^(设置|模型|词库|无法读取)/.test(error.message)
      ? error.message
      : '请先保留原文件，检查应用版本、磁盘空间和文件权限。'
    dialog.showErrorBox(`${step}初始化失败`, detail)
    app.quit()
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  const showWhenReady = () => { if (running) showMainWindow() }
  app.on('second-instance', showWhenReady)
  app.on('activate', showWhenReady)
  app.on('before-quit', event => {
    setQuitting(true)
    if (!running) return
    const win = getMainWindow()
    if (win && !win.isDestroyed()) saveBounds(win)
    const failures = saveChanges()
    if (!failures.length) return
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      title: '还有更改未保存',
      message: failures.join('、') + '保存失败',
      detail: '请返回应用并检查磁盘空间和文件权限，应用会自动重试。现在退出将丢失未保存的更改。',
      buttons: ['返回应用', '放弃未保存的更改并退出'],
      defaultId: 0,
      cancelId: 0
    })
    if (choice !== 1) {
      event.preventDefault()
      setQuitting(false)
      showMainWindow()
    }
  })
  void app.whenReady().then(boot)
}
