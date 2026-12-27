import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { injectCspPlugin } from './scripts/renderer-policy'
import { thirdPartyNotices } from './scripts/third-party'

export default defineConfig({
  // 主进程与 preload 均输出 CJS：
  // sandbox: true 的 preload 必须是 CJS；主进程同步采用 CJS 保持一套模块体系，最稳妥
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    build: { modulePreload: false },
    plugins: [react(), injectCspPlugin(), thirdPartyNotices()]
  }
})
