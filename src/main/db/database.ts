import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import initSqlJs, { type Database } from 'sql.js'

import { openVocabulary } from '../../shared/databaseSchema'
import { readOptionalFile } from '../storage'

let db: Database | null = null

export function dbPath(): string {
  return join(app.getPath('userData'), 'my-translate.db')
}

function wasmPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'sql-wasm.wasm')
    : join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
}

export async function initDatabase(): Promise<{ needFlush: boolean }> {
  db?.close()
  db = null
  const sql = await initSqlJs({ wasmBinary: readFileSync(wasmPath()) })
  const opened = openVocabulary(sql, readOptionalFile(dbPath()))
  db = opened.db
  return { needFlush: opened.needFlush }
}

export function getDb(): Database {
  if (!db) throw Error('数据库尚未初始化')
  return db
}
