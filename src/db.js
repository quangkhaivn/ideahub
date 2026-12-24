import { DatabaseSync } from 'node:sqlite';
import { fold, searchTerms } from './text.js';

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS inbox (
      id TEXT PRIMARY KEY, payload TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      content TEXT NOT NULL,
      title TEXT NOT NULL, summary TEXT NOT NULL,
      area TEXT NOT NULL, kind TEXT NOT NULL, tags TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      drive_id TEXT, drive_link TEXT,
      drive_state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(body);
  `);
  // Nâng cấp cơ sở dữ liệu tạo từ bản chưa có tệp đính kèm.
  const columns = db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name);
  for (const c of ['file_path', 'file_mime', 'file_ext']) {
    if (!columns.includes(c)) db.exec(`ALTER TABLE notes ADD COLUMN ${c} TEXT`);
  }
  const one = (sql) => { const s = db.prepare(sql); return (...a) => s.get(...a); };
  const many = (sql) => { const s = db.prepare(sql); return (...a) => s.all(...a); };
  const run = (sql) => { const s = db.prepare(sql); return (...a) => s.run(...a); };

  const insert = run(`INSERT OR IGNORE INTO notes
    (source_id, created_at, content, title, summary, area, kind, tags, file_path, file_mime, file_ext) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const insertFts = run('INSERT INTO notes_fts (rowid, body) VALUES (?, ?)');
  const bySource = one('SELECT * FROM notes WHERE source_id = ?');
  const markDeleted = run(`UPDATE notes SET deleted = 1,
    drive_state = CASE WHEN drive_state = 'synced' THEN 'trash' WHEN attempts > 0 THEN drive_state ELSE 'trashed' END
    WHERE id = ?`);
  const dropFts = run('DELETE FROM notes_fts WHERE rowid = ?');
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  return {
    close: () => db.close(),
    enqueue: run('INSERT OR IGNORE INTO inbox (id, payload) VALUES (?, ?)'),
    nextInbox: one('SELECT * FROM inbox WHERE done = 0 ORDER BY rowid LIMIT 1'),
    // Giữ lại mã tin để chống trùng, nhưng xóa nội dung sau khi xử lý.
    finishInbox: run(`UPDATE inbox SET done = 1, payload = '' WHERE id = ?`),

    addNote(n) {
      return tx(() => {
        const r = insert(n.sourceId, n.createdAt, n.content, n.title, n.summary, n.area, n.kind, n.tags.join(' '),
          n.file?.path ?? null, n.file?.mime ?? null, n.file?.ext ?? null);
        if (r.changes) insertFts(r.lastInsertRowid, fold([n.title, n.content, n.summary, n.tags.join(' ')].join('\n')));
        return bySource(n.sourceId);
      });
    },
    note: one('SELECT * FROM notes WHERE id = ?'),
    deleteNote: (id) => tx(() => { markDeleted(id); dropFts(id); }),
    recent: many('SELECT * FROM notes WHERE deleted = 0 AND created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?'),
    search(text, from, to, limit) {
      const q = searchTerms(text).map((w) => `"${w}"`).join(' OR ');
      if (!q) return [];
      return db.prepare(`SELECT n.* FROM notes_fts f JOIN notes n ON n.id = f.rowid
        WHERE notes_fts MATCH ? AND n.deleted = 0 AND n.created_at >= ? AND n.created_at < ?
        ORDER BY bm25(notes_fts) LIMIT ?`).all(q, from, to, limit);
    },

    toSync: many(`SELECT * FROM notes WHERE drive_state IN ('pending', 'trash') ORDER BY id`),
    startAttempt: run('UPDATE notes SET attempts = attempts + 1 WHERE id = ?'),
    uploaded: run(`UPDATE notes SET drive_id = ?, drive_link = ?,
      drive_state = CASE WHEN deleted = 1 THEN 'trash' ELSE 'synced' END WHERE id = ?`),
    trashed: run(`UPDATE notes SET drive_state = 'trashed' WHERE id = ?`),

    forgetFile: run('UPDATE notes SET file_path = NULL WHERE id = ?'),

    getSetting: (k) => one('SELECT value FROM settings WHERE key = ?')(k)?.value,
    setSetting: run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };
}
