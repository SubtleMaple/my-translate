import './compat'
import './native'
import { initDatabase, flushDatabase } from './database'
import { getSettings } from './settings'
import { createAndroidHandlers } from './host'
import { receiveNetwork, nativeFetch } from './network'
import { receiveExport } from './exporter'
import { deliver } from './delivery'
import { setFetchImpl } from '../main/llm/client'
import { enqueueAllPending } from '../main/services/vocabService'

let handlers: ReturnType<typeof createAndroidHandlers>
Object.assign(window, {
  receiveNetwork, receiveExport,
  flushStorage: () => {
    try { flushDatabase() } catch { /* 持久化层已告警并安排重试。 */ }
  },
  invokeService: (request: Parameters<typeof deliver>[1]) => deliver(handlers, request)
})
async function boot() {
  setFetchImpl(nativeFetch)
  getSettings()
  await initDatabase()
  handlers = createAndroidHandlers()
  AndroidHost.post(JSON.stringify({ ready: true }))
  enqueueAllPending()
}
void boot().catch((e) => AndroidHost.post(JSON.stringify({ fatal: (e as Error).message })))
