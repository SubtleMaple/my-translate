import { app, BrowserWindow, screen } from 'electron'
import { preview, title } from './identity'
import { join } from 'node:path'

import { getSettings, updateSettings } from './settings'
import type { WindowBounds } from '../shared/types'
import { fitWindow, MINIMAL, modeSize, NORMAL, titleControlsVisible, type WindowSize } from './windowLayout'

/**
 * 主窗口管理：无边框悬浮窗
 * - 按当前显示器工作区恢复窗口，处理拔屏、缩放和任务栏变化
 * - 关闭 → 隐藏到托盘（quitting 标记为 true 时才真正退出）
 * - 置顶 / 透明度的应用入口（编排逻辑在 ipc.ts / tray.ts，避免循环依赖）
 */

let mainWindow: BrowserWindow | null = null
let quitting = false

let layout = NORMAL
let beforeMinimal: { size: WindowSize; maximized: boolean } | null = null

export function isQuitting(): boolean {
  return quitting
}

export function setQuitting(v: boolean): void {
  quitting = v
}

export function forceQuit(): void {
  quitting = true
  app.quit()
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function clampOpacity(v: number): number {
  return Math.min(1, Math.max(0.5, v))
}

function displays() {
  const primary = screen.getPrimaryDisplay()
  return [primary, ...screen.getAllDisplays().filter(display => display.id !== primary.id)]
}

function applyBounds(win: BrowserWindow, target: WindowBounds | null): void {
  if (!target) return
  const b = win.getBounds()
  if (b.x !== target.x || b.y !== target.y || b.width !== target.width || b.height !== target.height) {
    win.setBounds(target)
  }
}

function recoverWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isMinimized() || quitting) return
  const monitors = displays()
  const areas = monitors.map(d => d.workArea)
  if (!areas.some(area => area.width > 0 && area.height > 0)) return
  if (win.isFullScreen()) {
    if (!titleControlsVisible(win.getContentBounds(), monitors.map(d => d.bounds))) win.setFullScreen(false)
    return
  }
  if (win.isMaximized()) {
    if (titleControlsVisible(win.getContentBounds(), areas)) return
    win.unmaximize()
    if (win.isMaximized()) return
  }
  applyBounds(win, fitWindow(areas, layout, win.getBounds()))
}

/** Wait for Windows to finish applying the related DPI and monitor events.
 * Do not reposition a window during an ordinary drag or manual resize. */
function watchDisplays(win: BrowserWindow): void {
  let pending: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    clearTimeout(pending)
    pending = setTimeout(() => {
      if (!win.isDestroyed() && win.isVisible()) recoverWindow(win)
    }, 120)
  }
  screen.on('display-added', schedule)
  screen.on('display-removed', schedule)
  screen.on('display-metrics-changed', schedule)
  win.on('show', schedule)
  win.on('restore', schedule)
  win.on('unmaximize', schedule)
  win.on('leave-full-screen', schedule)
  win.once('closed', () => {
    clearTimeout(pending)
    screen.off('display-added', schedule)
    screen.off('display-removed', schedule)
    screen.off('display-metrics-changed', schedule)
  })
}

export function saveBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  try {
    updateSettings({ window: { bounds: win.getNormalBounds() } })
  } catch (e) {
    console.error('[window] 保存窗口位置失败:', e)
  }
}

export function createMainWindow(): BrowserWindow {
  const settings = getSettings()
  layout = settings.ui.minimal ? MINIMAL : NORMAL
  // A saved compact window is not evidence of a previous normal size.
  beforeMinimal = null
  const initial = fitWindow(displays().map(d => d.workArea), layout, settings.window.bounds)

  const win = new BrowserWindow({
    title,
    ...(initial ?? layout.preferred),
    minWidth: layout.minimum.width,
    minHeight: layout.minimum.height,
    frame: false,
    resizable: true,
    show: false,
    icon: app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico'),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow = win

  win.setAlwaysOnTop(settings.window.alwaysOnTop)
  win.setOpacity(clampOpacity(settings.window.opacity))
  watchDisplays(win)

  win.once('ready-to-show', () => {
    recoverWindow(win)
    win.show()
  })

  win.on('close', (e) => {
    if (!quitting) {
      saveBounds(win)
      // 关闭 = 隐藏到托盘
      e.preventDefault()
      win.hide()
    }
  })

  win.on('closed', () => {
    mainWindow = null
  })

  // 只允许入口页拥有 preload 能力，拒绝词条、拖放或第三方链接引起的跳转。
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  const devUrl = !app.isPackaged && process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), preview ? { hash: 'preview' } : {})
  }

  return win
}

export function showMainWindow(): void {
  const win = getMainWindow() ?? createMainWindow()
  if (win.isMinimized()) win.restore()
  recoverWindow(win)
  if (!win.isVisible()) win.show()
  win.focus()
}

export function applyAlwaysOnTop(flag: boolean): void {
  getMainWindow()?.setAlwaysOnTop(flag)
}

export function applyOpacity(value: number): void {
  getMainWindow()?.setOpacity(clampOpacity(value))
}

/** Remember the normal size, but keep the user's latest monitor and position. */
export function applyMinimalMode(minimal: boolean, shrink = true): void {
  const win = getMainWindow()
  const next = minimal ? MINIMAL : NORMAL
  if (!win || win.isDestroyed() || layout === next) return

  // Windows can resize immediately upon raising the minimum. Capture first.
  const current = win.getNormalBounds()
  const size = minimal && !shrink ? current : modeSize(current, minimal, beforeMinimal?.size ?? null)
  const maximize = !minimal && beforeMinimal?.maximized &&
    (current.width < NORMAL.minimum.width || current.height < NORMAL.minimum.height)
  beforeMinimal = minimal ? { size: current, maximized: win.isMaximized() } : null
  layout = next
  if (minimal && shrink && win.isMaximized()) win.unmaximize()
  win.setMinimumSize(layout.minimum.width, layout.minimum.height)
  if (win.isMinimized() || win.isMaximized() || win.isFullScreen()) return
  applyBounds(win, fitWindow(displays().map(d => d.workArea), layout, current, size))
  if (maximize) win.maximize()
}
