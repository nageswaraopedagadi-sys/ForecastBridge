// Durable storage. One SQLite file; the only module that knows about it, so another database can take its place.
const { DatabaseSync, backup } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path');

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  // Exclusive: the planning rules run in memory, so exactly one server may use a database file
  db.exec(`PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS records (t TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (t, id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, supplier TEXT, hash TEXT, active INTEGER NOT NULL DEFAULT 1, created TEXT NOT NULL, seen TEXT);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS links (hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS apikeys (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created TEXT NOT NULL, used TEXT);
    CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, created TEXT NOT NULL, delivered TEXT, tries INTEGER NOT NULL DEFAULT 0, error TEXT);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS security (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user TEXT, what TEXT NOT NULL);`);
  const cache = new Map(), q = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
  const now = () => new Date().toISOString();
  function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  return {
    tx, now,
    all: (sql, ...a) => q(sql).all(...a), get: (sql, ...a) => q(sql).get(...a), run: (sql, ...a) => q(sql).run(...a),
    note: (user, what) => q('INSERT INTO security (at, user, what) VALUES (?, ?, ?)').run(now(), user, what),
    load(state) {
      for (const m of Object.values(state)) m.clear();
      for (const r of q("SELECT t, id, body FROM records WHERE t <> 'events'").all()) state[r.t]?.set(r.id, JSON.parse(r.body));
      for (const r of q("SELECT id, body FROM records WHERE t = 'events' ORDER BY id DESC LIMIT 5000").all().reverse()) state.events.set(r.id, JSON.parse(r.body));
    },
    save(changes, messages) {
      tx(() => {
        for (const c of changes) c.rec ? q('INSERT INTO records (t, id, body) VALUES (?, ?, ?) ON CONFLICT (t, id) DO UPDATE SET body = excluded.body').run(c.t, c.id, JSON.stringify(c.rec)) : q('DELETE FROM records WHERE t = ? AND id = ?').run(c.t, c.id);
        for (const m of messages) q('INSERT INTO outbox (body, created) VALUES (?, ?)').run(JSON.stringify(m), now());
      });
    },
    backup: to => backup(db, to), close: () => db.close()
  };
}
module.exports = { open };
