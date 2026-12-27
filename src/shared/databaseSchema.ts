import type { Database, SqlJsStatic } from 'sql.js'

const MIGRATIONS: readonly ((db: Database) => void)[] = [
  // v1：初始生词表
  (db) => {
    db.run(`
      CREATE TABLE IF NOT EXISTS vocabulary (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL,
        word_lower TEXT NOT NULL UNIQUE,
        phonetic TEXT NOT NULL DEFAULT '',
        pos TEXT NOT NULL DEFAULT '',
        brief TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        context_sentence TEXT NOT NULL DEFAULT '',
        fail_reason TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `)
    db.run('CREATE INDEX IF NOT EXISTS idx_vocab_created_at ON vocabulary(created_at)')
  },
  // v2：生词出现次数（重复加入时 count+1，不新建记录）
  (db) => {
    db.run('ALTER TABLE vocabulary ADD COLUMN count INTEGER NOT NULL DEFAULT 1')
  },
  // v3：仅新增摘录写来源，历史词头/详情/次数原样保留
  (db) => {
    db.run("ALTER TABLE vocabulary ADD COLUMN sources TEXT NOT NULL DEFAULT '[]'")
  },
  // v4：推荐辅助数据独立存储，不改写原词条。
  (db) => {
    db.run(`
      CREATE TABLE recommendation_analysis (entry_id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE recommendation_candidates (id TEXT PRIMARY KEY, word_lower TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE recommendation_history (word_lower TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT 'general', updated_at INTEGER NOT NULL DEFAULT 0, shown_at INTEGER NOT NULL DEFAULT 0, looked_up_at INTEGER NOT NULL DEFAULT 0, feedback_word TEXT NOT NULL DEFAULT '');
      CREATE TABLE recommendation_state (id INTEGER PRIMARY KEY CHECK(id = 1), payload TEXT NOT NULL);
    `)
  },
  // v5：记忆状态、评分日志和可恢复会话，与摘录次数分开。
  (db) => {
    db.run(`
      CREATE TABLE review_cards (entry_id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE review_sessions (id TEXT PRIMARY KEY, status TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE review_events (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, question_id TEXT NOT NULL, entry_id INTEGER NOT NULL, payload TEXT NOT NULL, reverted INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX idx_review_events_entry ON review_events(entry_id);
      CREATE UNIQUE INDEX idx_review_events_question ON review_events(session_id,question_id) WHERE reverted=0;
    `)
  }
]

export function getUserVersion(db: Database): number {
  const version = db.exec('PRAGMA user_version')[0]?.values[0]?.[0]
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw Error('词库版本无效，原文件已保留')
  }
  return version
}

export const DATABASE_VERSION = MIGRATIONS.length

// SQLite integrity_check does not detect an application table missing from a
// structurally valid SQLite file. Compile the projections without reading rows.
function verifyTables(db: Database): void {
  db.exec(`
    SELECT id, word, word_lower, phonetic, pos, brief, detail, note, status, context_sentence,
           fail_reason, created_at, updated_at, count, sources FROM vocabulary LIMIT 0;
    SELECT entry_id, fingerprint, payload FROM recommendation_analysis LIMIT 0;
    SELECT id, word_lower, payload, created_at FROM recommendation_candidates LIMIT 0;
    SELECT word_lower, kind, topic, updated_at, shown_at, looked_up_at, feedback_word FROM recommendation_history LIMIT 0;
    SELECT id, payload FROM recommendation_state LIMIT 0;
    SELECT entry_id, payload FROM review_cards LIMIT 0;
    SELECT id, status, payload FROM review_sessions LIMIT 0;
    SELECT id, session_id, question_id, entry_id, payload, reverted FROM review_events LIMIT 0;
  `)
}

export function migrate(db: Database): void {
  let v = getUserVersion(db)
  if (v > DATABASE_VERSION) throw Error('词库版本较新，请更新应用。原文件已保留')
  if (v === DATABASE_VERSION) return verifyTables(db)

  // DDL and user_version advance together, including upgrades spanning releases.
  db.run('BEGIN')
  try {
    while (v < DATABASE_VERSION) {
      MIGRATIONS[v](db)
      db.run(`PRAGMA user_version = ${++v}`)
    }
    verifyTables(db)
    db.run('COMMIT')
  } catch (error) {
    db.run('ROLLBACK')
    throw error
  }
}

/** Only a missing file is a fresh installation. Never publish a half-open DB. */
export function openVocabulary(sql: SqlJsStatic, bytes: Uint8Array | null): { db: Database; needFlush: boolean } {
  if (bytes !== null && bytes.length < 100) throw Error('词库文件不完整，原文件已保留')
  const db = new sql.Database(bytes ?? undefined)
  try {
    const version = getUserVersion(db)
    if (bytes !== null && version === 0) throw Error('无法识别词库版本，原文件已保留')
    if (db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0] !== 'ok') {
      throw Error('词库校验失败，原文件已保留')
    }
    migrate(db)
    return { db, needFlush: version !== DATABASE_VERSION }
  } catch (error) {
    db.close()
    throw error
  }
}
