import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** 只有打包身份决定应用标识。展示用的 URL 片段不会改变数据目录或允许的命令。 */
export const preview = app.isPackaged && app.getName() === 'My Translate Preview'
export const title = !app.isPackaged ? 'My Translate · 开发版' : preview ? 'My Translate · 预览版' : 'My Translate'
export const applicationId = preview ? 'com.mytranslate.app.preview' : 'com.mytranslate.app'

/** 在申请单实例锁及初始化 Chromium 会话之前选定目录。打包版本完全忽略开发覆盖项。 */
export function configureIdentity(): void {
  if (app.isPackaged) {
    if (process.platform === 'win32') app.setAppUserModelId(applicationId)
    return
  }
  const override = process.env.MY_TRANSLATE_USER_DATA
  const profile = override ? resolve(override) : join(app.getPath('appData'), 'My Translate Development')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
}
