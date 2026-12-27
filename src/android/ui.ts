import './compat'
// react-markdown uses Object.hasOwn, which is missing on older vendor WebViews.
import 'core-js/stable/object/has-own'
import '../preload/index'
import { ipcRenderer } from './rendererBridge'
import { toast } from 'sonner'
import '../renderer/src/main'
import './mobile.css'
document.documentElement.dataset.platform = 'android'
// Early Chromium accepts the gap property for grids but silently ignores it on flexbox.
const probe = document.createElement('div')
probe.style.cssText = 'display:flex;position:absolute;visibility:hidden;flex-direction:column;row-gap:1px'
probe.append(document.createElement('div'), document.createElement('div'))
document.body.append(probe)
if (probe.scrollHeight !== 1) document.documentElement.dataset.flexGap = 'legacy'
probe.remove()
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
  readText: async () => {
    const result = JSON.parse(window.AndroidUI.clipboard('read', ''))
    if (result.error) throw Error(result.error)
    return result.value || ''
  },
  writeText: async (value: string) => {
    const result = JSON.parse(window.AndroidUI.clipboard('write', value))
    if (result.error) throw Error(result.error)
  }
} })
ipcRenderer.on('storage:error', (_event, message) => toast.error(message, { id: 'storage', duration: Infinity }))
ipcRenderer.on('storage:restored', () => toast.success('已重新保存到手机', { id: 'storage', duration: 3000 }))
