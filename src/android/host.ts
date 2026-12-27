import { commandHandlers } from '../main/application/commands'
import { listVocab } from '../main/db/vocabRepo'
import { createVocabExporter } from './exporter'
import { emit } from './delivery'

declare const __APP_VERSION__: string

export function createAndroidHandlers() {
  return commandHandlers({
    emit,
    exportVocab: createVocabExporter({
      readAll: () => listVocab({ sortBy: 'alpha' }),
      appVersion: () => __APP_VERSION__
    })
  })
}
