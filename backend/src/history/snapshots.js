const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const MAX_HISTORY_BYTES = 32 * 1024 * 1024;

function createSnapshotHistory({ db, authenticate }) {
  if (typeof authenticate !== 'function') throw new TypeError('Authentication required');
  db.exec(`CREATE TABLE IF NOT EXISTS history_snapshots (
    id INTEGER PRIMARY KEY, document_id TEXT NOT NULL, sender TEXT NOT NULL,
    content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  async function authorize(document, credential, action) {
    if (typeof document !== 'string' || !document || document.length > 1024) throw new Error('Invalid document');
    const sender = await authenticate(credential, document, action);
    if (typeof sender !== 'string' || !sender) throw new Error('Unauthorized');
    return sender;
  }

  function recordAccepted(document, sender, content) {
    if (typeof document !== 'string' || !document || document.length > 1024 ||
        typeof sender !== 'string' || typeof content !== 'string' ||
        Buffer.byteLength(content) > MAX_SNAPSHOT_BYTES) throw new Error('Invalid snapshot');
    const usage = db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(content AS BLOB))), 0) AS bytes FROM history_snapshots WHERE document_id = ?').get(document);
    if (usage.count >= 10000 || usage.bytes + Buffer.byteLength(content) > MAX_HISTORY_BYTES) throw new Error('Snapshot storage limit');
    return Number(db.prepare('INSERT INTO history_snapshots (document_id, sender, content) VALUES (?, ?, ?)').run(document, sender, content).lastInsertRowid);
  }

  return {
    recordAccepted,
    async list(document, credential) {
      await authorize(document, credential, 'read');
      return db.prepare('SELECT id, sender, created_at FROM history_snapshots WHERE document_id = ? ORDER BY id DESC LIMIT 100').all(document).map(row => ({ ...row }));
    },
    async record(document, credential, content) {
      const sender = await authorize(document, credential, 'write');
      return recordAccepted(document, sender, content);
    },
    async diff(document, credential, from, to) {
      await authorize(document, credential, 'read');
      if (!Number.isSafeInteger(from) || from < 1 || !Number.isSafeInteger(to) || to < 1) throw new Error('Invalid snapshot');
      const find = db.prepare('SELECT content FROM history_snapshots WHERE document_id = ? AND id = ?');
      const before = find.get(document, from);
      const after = find.get(document, to);
      if (!before || !after) throw new Error('Snapshot not found');
      const a = before.content.match(/[^\n]*\n|[^\n]+$/g) || [];
      const b = after.content.match(/[^\n]*\n|[^\n]+$/g) || [];
      let start = 0, end = 0;
      while (start < a.length && start < b.length && a[start] === b[start]) start++;
      while (end < a.length - start && end < b.length - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
      const parts = [
        { type: 'equal', lines: a.slice(0, start) },
        { type: 'removed', lines: a.slice(start, a.length - end) },
        { type: 'added', lines: b.slice(start, b.length - end) },
        { type: 'equal', lines: end ? a.slice(-end) : [] }
      ];
      return parts.filter(part => part.lines.length);
    }
  };
}

module.exports = { createSnapshotHistory };
