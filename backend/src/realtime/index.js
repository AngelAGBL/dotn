const Y = require('yjs');
const { createHash } = require('node:crypto');
const { createSnapshotHistory } = require('../history/snapshots');

const hash = value => createHash('sha256').update(value).digest('hex');
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

function createCollaboration({ db, taskStore, authenticate }) {
  const snapshots = createSnapshotHistory({ db, authenticate });
  db.exec(`
    CREATE TABLE IF NOT EXISTS collaboration_documents (
      document_id TEXT PRIMARY KEY, state BLOB NOT NULL, disk_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collaboration_updates (
      seq INTEGER PRIMARY KEY, document_id TEXT NOT NULL, sender TEXT NOT NULL,
      update_blob BLOB NOT NULL, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  let queue = Promise.resolve();
  function run(action) {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  }
  async function authorize(documentId, credential, action) {
    if (typeof documentId !== 'string' || !documentId || documentId.length > 1024) throw new Error('Invalid document');
    const sender = await authenticate(credential, documentId, action);
    if (typeof sender !== 'string' || !sender) throw new Error('Unauthorized');
    return sender;
  }
  async function load(documentId) {
    let row = db.prepare('SELECT state, disk_hash FROM collaboration_documents WHERE document_id = ?').get(documentId);
    if (!row) {
      const content = await taskStore.read(documentId);
      if (typeof content !== 'string') throw new Error('Invalid document content');
      if (Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) throw new Error('Document storage limit');
      const doc = new Y.Doc();
      doc.getText('markdown').insert(0, content);
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO collaboration_documents VALUES (?, ?, ?)').run(documentId, Y.encodeStateAsUpdate(doc), hash(content));
        snapshots.recordAccepted(documentId, '', content);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      row = db.prepare('SELECT state, disk_hash FROM collaboration_documents WHERE document_id = ?').get(documentId);
    }
    const doc = new Y.Doc();
    Y.applyUpdate(doc, row.state);
    if (!db.prepare('SELECT 1 FROM history_snapshots WHERE document_id = ? LIMIT 1').get(documentId)) {
      snapshots.recordAccepted(documentId, '', doc.getText('markdown').toString());
    }
    return { doc, state: row.state, diskHash: row.disk_hash };
  }
  return {
    withUnopenedDocument(documentIds, action) {
      return run(() => {
        if (documentIds.some(documentId =>
          db.prepare('SELECT 1 FROM collaboration_documents WHERE document_id = ?').get(documentId) ||
          db.prepare('SELECT 1 FROM collaboration_updates WHERE document_id = ?').get(documentId))) return null;
        return action();
      });
    },
    history(documentId, credential) {
      return run(async () => {
        await authorize(documentId, credential, 'read');
        return db.prepare('SELECT seq, sender, received_at FROM collaboration_updates WHERE document_id = ? ORDER BY seq DESC LIMIT 100').all(documentId).map(row => ({ ...row }));
      });
    },
    open(documentId, credential) {
      return run(async () => {
        await authorize(documentId, credential, 'read');
        const { doc, diskHash } = await load(documentId);
        const content = await taskStore.read(documentId);
        if (typeof content !== 'string') throw new Error('Invalid document content');
        const state = Y.encodeStateAsUpdate(doc);
        state.conflict = hash(content) !== diskHash;
        return state;
      });
    },
    update(documentId, credential, update) {
      return run(async () => {
        const sender = await authorize(documentId, credential, 'write');
        if (!(update instanceof Uint8Array) || update.length === 0 || update.length > 1024 * 1024) throw new Error('Invalid update');
        if (db.prepare('SELECT 1 FROM collaboration_updates WHERE document_id = ? AND update_blob = ? LIMIT 1').get(documentId, update)) return;
        const { doc, state: previousState } = await load(documentId);
        Y.applyUpdate(doc, update);
        const state = Y.mergeUpdates([previousState, update]);
        const { total } = db.prepare('SELECT COALESCE(SUM(length(update_blob)), 0) AS total FROM collaboration_updates WHERE document_id = ?').get(documentId);
        if (state.length + total + update.length > MAX_DOCUMENT_BYTES) throw new Error('Document storage limit');
        db.exec('BEGIN');
        try {
          db.prepare('INSERT INTO collaboration_updates (document_id, sender, update_blob) VALUES (?, ?, ?)').run(documentId, sender, update);
          db.prepare('UPDATE collaboration_documents SET state = ? WHERE document_id = ?').run(state, documentId);
          snapshots.recordAccepted(documentId, sender, doc.getText('markdown').toString());
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      });
    },
    save(documentId, credential) {
      return run(async () => {
        await authorize(documentId, credential, 'write');
        const { doc, diskHash } = await load(documentId);
        const current = await taskStore.read(documentId);
        if (typeof current !== 'string' || hash(current) !== diskHash) return { status: 'conflict' };
        const text = doc.getText('markdown').toString();
        if (text !== current) {
          // shortcut: external writers can race this check, require coordinated conditional writes for strict protection.
          await taskStore.write(documentId, text);
          db.prepare('UPDATE collaboration_documents SET disk_hash = ? WHERE document_id = ?').run(hash(text), documentId);
        }
        return { status: 'saved' };
      });
    }
  };
}

module.exports = { createCollaboration };
