const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const Y = require('yjs');
const { createCollaboration } = require('../src/realtime');

test('persists authenticated updates, recovers them and rejects external changes', async () => {
  const db = new DatabaseSync(':memory:');
  let content = 'initial';
  const taskStore = {
    async read() { return content; },
    async write(_id, text) { content = text; }
  };
  const authenticate = async token => token === 'valid' ? 'alice' : null;
  const service = createCollaboration({ db, taskStore, authenticate });
  const initial = await service.open('task', 'valid');
  const client = new Y.Doc();
  Y.applyUpdate(client, initial);
  const vector = Y.encodeStateVector(client);
  client.getText('markdown').insert(7, ' edit');
  const update = Y.encodeStateAsUpdate(client, vector);
  await assert.rejects(service.update('task', 'invalid', update), /unauthorized/i);
  await service.update('task', 'valid', update);
  assert.equal(db.prepare('SELECT sender FROM collaboration_updates').get().sender, 'alice');
  assert.equal((await service.save('task', 'valid')).status, 'saved');
  assert.equal(content, 'initial edit');
  const recovered = createCollaboration({ db, taskStore, authenticate });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await recovered.open('task', 'valid'));
  assert.equal(doc.getText('markdown').toString(), 'initial edit');
  content = 'external';
  assert.equal((await recovered.save('task', 'valid')).status, 'conflict');
  assert.equal(content, 'external');
  db.close();
});

test('retransmitting an identical update does not duplicate its audit entry', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({
    db, authenticate: async () => 'alice',
    taskStore: { read: async () => 'a', write: async () => {} }
  });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('task', 'session'));
  const before = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(1, 'b');
  const update = Y.encodeStateAsUpdate(doc, before);
  await service.update('task', 'session', update);
  await service.update('task', 'session', update);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collaboration_updates').get().n, 1);
  db.close();
});

test('history is authenticated and isolated per document', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({
    db, authenticate: async token => token === 'ok' ? 'alice' : null,
    taskStore: { read: async () => 'a', write: async () => {} }
  });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('one', 'ok'));
  const before = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(1, 'b');
  await service.update('one', 'ok', Y.encodeStateAsUpdate(doc, before));
  await assert.rejects(service.history('one', 'bad'), /unauthorized/i);
  assert.deepEqual(await service.history('two', 'ok'), []);
  assert.equal((await service.history('one', 'ok'))[0].sender, 'alice');
  db.close();
});

test('open reports external conflict without losing pending edits', async () => {
  const db = new DatabaseSync(':memory:');
  let content = 'original';
  const service = createCollaboration({ db, authenticate: async () => 'alice',
    taskStore: { read: async () => content, write: async (_id, text) => { content = text; } } });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('task', 'ok'));
  const vector = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(8, ' pending');
  await service.update('task', 'ok', Y.encodeStateAsUpdate(doc, vector));
  content = 'external';
  const result = await service.open('task', 'ok');
  assert.equal(result.conflict, true);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, result);
  assert.equal(restored.getText('markdown').toString(), 'original pending');
  assert.equal(content, 'external');
  db.close();
});

test('rejects updates exceeding per-document storage without changing state', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({ db, authenticate: async () => 'alice',
    taskStore: { read: async () => '', write: async () => {} } });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('task', 'ok'));
  for (let i = 0; i < 6; i++) {
    const vector = Y.encodeStateVector(doc);
    doc.getText('markdown').insert(doc.getText('markdown').length, 'x'.repeat(900000));
    const update = Y.encodeStateAsUpdate(doc, vector);
    if (i < 4) await service.update('task', 'ok', update);
    else {
      await assert.rejects(service.update('task', 'ok', update), /limit/i);
      break;
    }
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collaboration_updates').get().n, 4);
  db.close();
});

test('captures current base and each accepted update atomically with its sender', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({ db, authenticate: async user => user,
    taskStore: { read: async () => 'base\n', write: async () => {} } });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('task', 'alice'));
  let rows = db.prepare('SELECT sender, content FROM history_snapshots ORDER BY id').all().map(row => ({ ...row }));
  assert.deepEqual(rows, [{ sender: '', content: 'base\n' }]);
  const vector = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(5, 'edit');
  const update = Y.encodeStateAsUpdate(doc, vector);
  await service.update('task', 'bob', update);
  await service.update('task', 'bob', update);
  rows = db.prepare('SELECT sender, content FROM history_snapshots ORDER BY id').all().map(row => ({ ...row }));
  assert.deepEqual(rows, [{ sender: '', content: 'base\n' }, { sender: 'bob', content: 'base\nedit' }]);
  db.exec("CREATE TRIGGER fail_snapshot BEFORE INSERT ON history_snapshots BEGIN SELECT RAISE(ABORT, 'snapshot failure'); END");
  const nextVector = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(9, '!');
  await assert.rejects(service.update('task', 'alice', Y.encodeStateAsUpdate(doc, nextVector)), /snapshot failure/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM collaboration_updates').get().n, 1);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, await service.open('task', 'alice'));
  assert.equal(restored.getText('markdown').toString(), 'base\nedit');
  db.close();
});

test('snapshot quota rejects update without persisting it', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({ db, authenticate: async () => 'alice',
    taskStore: { read: async () => 'base', write: async () => {} } });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, await service.open('task', 'ok'));
  db.prepare('INSERT INTO history_snapshots (document_id, sender, content) VALUES (?, ?, ?)').run('task', 'old', 'x'.repeat(32 * 1024 * 1024 - 4));
  const vector = Y.encodeStateVector(doc);
  doc.getText('markdown').insert(4, 'x');
  await assert.rejects(service.update('task', 'ok', Y.encodeStateAsUpdate(doc, vector)), /Snapshot storage limit/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM collaboration_updates').get().n, 0);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, await service.open('task', 'ok'));
  assert.equal(restored.getText('markdown').toString(), 'base');
  db.close();
});

test('legacy collaborative state gets a current baseline without inventing old versions', async () => {
  const db = new DatabaseSync(':memory:');
  const service = createCollaboration({ db, authenticate: async () => 'alice',
    taskStore: { read: async () => 'external', write: async () => {} } });
  const legacy = new Y.Doc();
  legacy.getText('markdown').insert(0, 'legacy pending');
  db.prepare('INSERT INTO collaboration_documents VALUES (?, ?, ?)').run('task', Y.encodeStateAsUpdate(legacy), 'old-hash');
  await service.open('task', 'ok');
  const rows = db.prepare('SELECT sender, content, created_at FROM history_snapshots').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sender, '');
  assert.equal(rows[0].content, 'legacy pending');
  assert.match(rows[0].created_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  db.close();
});
