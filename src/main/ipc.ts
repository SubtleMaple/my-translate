import { app, dialog, ipcMain } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/ipc'
import { commandHandlers } from './application/commands'
import type { HostPorts } from './application/ports'
import { listVocab } from './db/vocabRepo'
import { createVocabExporter } from './services/vocabExportService'
import { refreshTrayMenu } from './tray'
import { applyAlwaysOnTop, applyMinimalMode, applyOpacity, getMainWindow } from './window'

const emit: HostPorts['emit'] = (channel, value) => {
  const win = getMainWindow()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, value)
}

const desktop: HostPorts['desktop'] = {
  setAlwaysOnTop(flag) {
    applyAlwaysOnTop(flag)
    refreshTrayMenu()
    emit(IPC.WindowAlwaysOnTopChanged, flag)
  },
  setOpacity: applyOpacity,
  setMinimal: applyMinimalMode,
  minimize: () => getMainWindow()?.minimize(),
  hide: () => getMainWindow()?.close()
}

export function registerIpcHandlers(): void {
  const exportVocab = createVocabExporter({
    readAll: () => listVocab({ sortBy: 'alpha' }),
    appVersion: () => app.getVersion(),
    chooseFile: async (format, defaultName) => {
      const win = getMainWindow()
      if (!win || win.isDestroyed()) throw Error('窗口不可用')
      const result = await dialog.showSaveDialog(win, {
        title: '导出全部词条',
        defaultPath: join(app.getPath('documents'), defaultName),
        buttonLabel: '导出',
        filters: [{ name: format === 'json' ? 'JSON 完整词库' : 'CSV 表格数据', extensions: [format] }],
        properties: ['showOverwriteConfirmation', 'createDirectory']
      })
      return result.canceled ? null : result.filePath || null
    }
  })

  for (const [channel, handle] of commandHandlers({ emit, exportVocab, desktop })) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const win = getMainWindow()
      if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame) throw Error('无法识别的请求来源')
      return handle(...args)
    })
  }
}
