import type { BindParams, SqlValue } from 'sql.js'

import { getDb } from './database'
import { markDirty } from './persist'

/** 初次建立索引等流式读取只持有当前行，解析失败也会释放游标。 */
export function visitRows(sql: string, params: BindParams, visit: (row: SqlValue[]) => void): void {
  const stmt = getDb().prepare(sql)
  try {
    stmt.bind(params)
    while (stmt.step()) visit(stmt.get())
  } finally {
    stmt.free()
  }
}

/** 逐行投影，避免在内存里同时滞留原始大字段和转换后的完整结果集。 */
export function mapRows<T>(sql: string, params: BindParams, project: (row: SqlValue[]) => T): T[] {
  const result: T[] = []
  visitRows(sql, params, row => result.push(project(row)))
  return result
}

export function rows(sql: string, params: BindParams = []): SqlValue[][] {
  return mapRows(sql, params, row => row)
}

let depth = 0

/** 事务中读取的临时状态不得进入跨请求缓存。 */
export function isInTransaction(): boolean {
  return depth > 0
}

/**
 * 仅用于同步写操作。先完成所有异步工作，再开启事务。
 * 同一调用栈的子事务使用 SAVEPOINT，只有最外层提交后才安排平台持久化。
 * 不要与手写 BEGIN 混用；导出/落盘须在事务外进行。
 */
export function transaction<T>(operation: () => T extends PromiseLike<unknown> ? never : T): T {
  const db = getDb()
  const nested = depth > 0
  const savepoint = `nested_${depth}`
  db.run(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN')
  depth++
  let value: T
  try {
    value = operation()
    if (value && typeof (value as { then?: unknown }).then === 'function') {
      throw Error('数据库事务不支持异步操作')
    }
    db.run(nested ? `RELEASE ${savepoint}` : 'COMMIT')
  } catch (error) {
    try {
      if (nested) {
        db.run(`ROLLBACK TO ${savepoint}`)
        db.run(`RELEASE ${savepoint}`)
      } else db.run('ROLLBACK')
    } catch {
      // SQLite 可能已经因 RAISE(ROLLBACK) 等错误回滚，保留原始失败原因。
    }
    throw error
  } finally {
    depth--
  }
  if (!nested) markDirty()
  return value
}
