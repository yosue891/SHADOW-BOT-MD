import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys'

const DEFAULT_DB_PATH = path.join(process.cwd(), 'database', 'shadow.sqlite')
const instances = new Map()

export function openSqlite(dbPath = DEFAULT_DB_PATH) {
  const abs = path.resolve(dbPath)
  const existing = instances.get(abs)
  if (existing) return existing
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const db = new DatabaseSync(abs)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -8000;
    CREATE TABLE IF NOT EXISTS db_entries (
      bucket TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (bucket, key)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS kv_store (
      ns TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (ns, key)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS auth_state (
      session TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (session, key)
    ) WITHOUT ROWID;
  `)
  instances.set(abs, db)
  return db
}

export function closeAllSqlite() {
  for (const [abs, db] of instances) {
    try { db.close() } catch {}
    instances.delete(abs)
  }
}

export function createKV(ns, dbPath = DEFAULT_DB_PATH) {
  const db = openSqlite(dbPath)
  const stmtGet = db.prepare('SELECT value FROM kv_store WHERE ns = ? AND key = ?')
  const stmtSet = db.prepare('INSERT INTO kv_store (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
  const stmtDel = db.prepare('DELETE FROM kv_store WHERE ns = ? AND key = ?')
  const stmtAll = db.prepare('SELECT key, value FROM kv_store WHERE ns = ? ORDER BY updated_at ASC')
  const stmtTrim = db.prepare('DELETE FROM kv_store WHERE ns = ? AND key NOT IN (SELECT key FROM kv_store WHERE ns = ? ORDER BY updated_at DESC LIMIT ?)')

  return {
    get(key) {
      const row = stmtGet.get(ns, String(key))
      if (!row) return undefined
      try { return JSON.parse(row.value) } catch { return row.value }
    },
    put(key, value) {
      stmtSet.run(ns, String(key), JSON.stringify(value), Date.now())
    },
    del(key) {
      stmtDel.run(ns, String(key))
    },
    entries() {
      return stmtAll.all(ns).map(r => {
        try { return [r.key, JSON.parse(r.value)] } catch { return [r.key, r.value] }
      })
    },
    putMany(pairs, maxEntries = 0) {
      if (!pairs.length) return
      const now = Date.now()
      db.exec('BEGIN')
      try {
        for (const [k, v] of pairs) {
          stmtSet.run(ns, String(k), JSON.stringify(v), now)
        }
        if (maxEntries > 0) stmtTrim.run(ns, ns, maxEntries)
        db.exec('COMMIT')
      } catch (e) {
        try { db.exec('ROLLBACK') } catch {}
        throw e
      }
    }
  }
}

export class SQLiteLow {
  constructor(dbPath = DEFAULT_DB_PATH, legacyJsonPath = 'database.json') {
    this.dbPath = dbPath
    this.legacyJsonPath = legacyJsonPath
    this.data = null
    this._db = null
    this._snapshots = new Map()
    this._stmts = null
  }

  _ensure() {
    if (this._db) return this._db
    const db = openSqlite(this.dbPath)
    this._db = db
    this._stmts = {
      selectAll: db.prepare('SELECT bucket, key, value FROM db_entries'),
      upsert: db.prepare('INSERT INTO db_entries (bucket, key, value) VALUES (?, ?, ?) ON CONFLICT(bucket, key) DO UPDATE SET value = excluded.value'),
      del: db.prepare('DELETE FROM db_entries WHERE bucket = ? AND key = ?'),
      count: db.prepare('SELECT COUNT(*) AS c FROM db_entries')
    }
    return db
  }

  async read() {
    this._ensure()
    const rows = this._stmts.selectAll.all()
    if (!rows.length && this.legacyJsonPath && fs.existsSync(this.legacyJsonPath)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(this.legacyJsonPath, 'utf8'))
        if (legacy && typeof legacy === 'object') {
          this.data = legacy
          await this.write()
          try { fs.renameSync(this.legacyJsonPath, `${this.legacyJsonPath}.migrated`) } catch {}
          return
        }
      } catch {}
    }
    const out = {}
    this._snapshots.clear()
    for (const row of rows) {
      if (row.bucket === '__root__') {
        try { out[row.key] = JSON.parse(row.value) } catch {}
      } else {
        if (!out[row.bucket] || typeof out[row.bucket] !== 'object') out[row.bucket] = {}
        try { out[row.bucket][row.key] = JSON.parse(row.value) } catch {}
      }
      this._snapshots.set(`${row.bucket}\0${row.key}`, row.value)
    }
    this.data = out
  }

  async write() {
    if (!this.data || typeof this.data !== 'object') return
    const db = this._ensure()
    const seen = new Set()
    const upserts = []

    for (const [bucket, val] of Object.entries(this.data)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        for (const [key, item] of Object.entries(val)) {
          if (item === undefined) continue
          const id = `${bucket}\0${key}`
          seen.add(id)
          const serialized = JSON.stringify(item)
          if (this._snapshots.get(id) !== serialized) {
            upserts.push([bucket, key, serialized, id])
          }
        }
      } else if (val !== undefined) {
        const id = `__root__\0${bucket}`
        seen.add(id)
        const serialized = JSON.stringify(val)
        if (this._snapshots.get(id) !== serialized) {
          upserts.push(['__root__', bucket, serialized, id])
        }
      }
    }

    const deletes = []
    for (const id of this._snapshots.keys()) {
      if (!seen.has(id)) {
        const sep = id.indexOf('\0')
        deletes.push([id.slice(0, sep), id.slice(sep + 1), id])
      }
    }

    if (!upserts.length && !deletes.length) return

    db.exec('BEGIN')
    try {
      for (const [b, k, s, id] of upserts) {
        this._stmts.upsert.run(b, k, s)
        this._snapshots.set(id, s)
      }
      for (const [b, k, id] of deletes) {
        this._stmts.del.run(b, k)
        this._snapshots.delete(id)
      }
      db.exec('COMMIT')
    } catch (e) {
      try { db.exec('ROLLBACK') } catch {}
      throw e
    }
  }
}

function normalizeSessionId(sessionDir) {
  return path.relative(process.cwd(), path.resolve(sessionDir)).replace(/\\/g, '/') || 'default'
}

export async function useSQLiteAuthState(sessionDir, dbPath = DEFAULT_DB_PATH) {
  const db = openSqlite(dbPath)
  const session = normalizeSessionId(sessionDir)
  const stmtGet = db.prepare('SELECT value FROM auth_state WHERE session = ? AND key = ?')
  const stmtSet = db.prepare('INSERT INTO auth_state (session, key, value) VALUES (?, ?, ?) ON CONFLICT(session, key) DO UPDATE SET value = excluded.value')
  const stmtDel = db.prepare('DELETE FROM auth_state WHERE session = ? AND key = ?')
  const stmtCount = db.prepare('SELECT COUNT(*) AS c FROM auth_state WHERE session = ?')

  const writeData = (key, data) => {
    stmtSet.run(session, key, JSON.stringify(data, BufferJSON.replacer))
  }
  const readData = (key) => {
    const row = stmtGet.get(session, key)
    if (!row) return null
    try { return JSON.parse(row.value, BufferJSON.reviver) } catch { return null }
  }
  const removeData = (key) => {
    stmtDel.run(session, key)
  }

  if (stmtCount.get(session).c === 0 && sessionDir && fs.existsSync(sessionDir)) {
    try {
      const files = fs.readdirSync(sessionDir).filter(f => f.endsWith('.json') && f !== 'config.json')
      if (files.length) {
        db.exec('BEGIN')
        try {
          for (const file of files) {
            const raw = fs.readFileSync(path.join(sessionDir, file), 'utf8')
            const key = file.slice(0, -5)
            stmtSet.run(session, key, raw)
          }
          db.exec('COMMIT')
        } catch {
          try { db.exec('ROLLBACK') } catch {}
        }
      }
    } catch {}
  }

  const creds = readData('creds') || initAuthCreds()

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {}
          for (const id of ids) {
            let value = readData(`${type}-${id}`)
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value)
            }
            data[id] = value
          }
          return data
        },
        set: async (data) => {
          db.exec('BEGIN')
          try {
            for (const category in data) {
              for (const id in data[category]) {
                const value = data[category][id]
                const key = `${category}-${id}`
                if (value) writeData(key, value)
                else removeData(key)
              }
            }
            db.exec('COMMIT')
          } catch (e) {
            try { db.exec('ROLLBACK') } catch {}
            throw e
          }
        }
      }
    },
    saveCreds: async () => {
      writeData('creds', creds)
    },
    clearSession: () => {
      db.prepare('DELETE FROM auth_state WHERE session = ?').run(session)
    }
  }
}

export function clearSQLiteSession(sessionDir, dbPath = DEFAULT_DB_PATH) {
  const db = openSqlite(dbPath)
  db.prepare('DELETE FROM auth_state WHERE session = ?').run(normalizeSessionId(sessionDir))
}

export function listRegisteredSessions(prefixDir, dbPath = DEFAULT_DB_PATH) {
  const db = openSqlite(dbPath)
  const prefix = normalizeSessionId(prefixDir).replace(/\/+$/, '') + '/'
  const rows = db.prepare("SELECT session, value FROM auth_state WHERE key = 'creds' AND session LIKE ?").all(`${prefix}%`)
  const out = []
  for (const row of rows) {
    try {
      const creds = JSON.parse(row.value)
      if (creds?.registered === true) out.push(row.session)
    } catch {}
  }
  return out
}
