import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { injectCspPlugin } from '../scripts/renderer-policy'
import { thirdPartyNotices } from '../scripts/third-party'
export default defineConfig({
  root: '.', base: '/',
  define: { 'process.platform': JSON.stringify('android') },
  resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared'), electron: resolve('src/android/rendererBridge.ts') } },
  plugins: [react(), injectCspPlugin(), thirdPartyNotices()],
  build: {
    target: 'chrome80', modulePreload: false,
    outDir: 'android/app/src/main/assets/ui', emptyOutDir: true, rollupOptions: { input: 'android/index.html' }
  }
})
