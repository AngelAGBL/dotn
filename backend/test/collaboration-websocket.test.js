const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const express = require('ultimate-express');
const WebSocket = require('ws');
const Y = require('yjs');
const { mountCollaboration } = require('../src/realtime/transport');

test('websocket syncs authenticated updates and rechecks the session', async () => {
  const app = express();
  const db = new DatabaseSync(':memory:');
  let active = true;
  mountCollaboration({
    app, db, origin: 'https://example.test',
    authenticate: async headers => active && headers.cookie === 'session=ok' ? 'alice' : null,
    taskStore: { read: async () => 'a', write: async () => {} }
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const socket = new WebSocket(`ws://127.0.0.1:${app.address().port}/api/collaboration`, {
    headers: { origin: 'https://example.test', cookie: 'session=ok' }
  });
  try {
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'open', document: 'task.md' }));
    const [initial] = await once(socket, 'message');
    assert.equal(JSON.parse(initial).conflict, false);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(JSON.parse(initial).update, 'base64'));
    const vector = Y.encodeStateVector(doc);
    doc.getText('markdown').insert(1, 'b');
    socket.send(JSON.stringify({ type: 'update', update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString('base64') }));
    const [ack] = await once(socket, 'message');
    assert.equal(JSON.parse(ack).type, 'ack');
    assert.equal(db.prepare('SELECT sender FROM collaboration_updates').get().sender, 'alice');
    active = false;
    const closed = once(socket, 'close');
    socket.send(JSON.stringify({ type: 'save' }));
    assert.equal((await closed)[0], 1008);
  } finally {
    socket.terminate();
    await new Promise(resolve => app.close(resolve));
    db.close();
  }
});

test('closes a connection that exceeds its pending message limit', async () => {
  const app = express();
  const db = new DatabaseSync(':memory:');
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  mountCollaboration({
    app, db, origin: 'https://example.test',
    authenticate: async (_headers, _id, action) => {
      if (action !== 'connect') await blocked;
      return 'alice';
    },
    taskStore: { read: async () => 'a', write: async () => {} }
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const socket = new WebSocket(`ws://127.0.0.1:${app.address().port}/api/collaboration`, { headers: { origin: 'https://example.test' } });
  try {
    await once(socket, 'open');
    const closed = once(socket, 'close');
    for (let i = 0; i < 20; i++) socket.send(JSON.stringify({ type: 'open', document: 'a.md' }));
    assert.equal((await closed)[0], 1008);
  } finally {
    release();
    socket.terminate();
    await new Promise(resolve => app.close(resolve));
    db.close();
  }
});

test('reports snapshot quota without acknowledging the rejected update', async () => {
  const app = express();
  const db = new DatabaseSync(':memory:');
  mountCollaboration({ app, db, origin: 'https://example.test',
    authenticate: async () => 'alice', taskStore: { read: async () => 'a', write: async () => {} } });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const socket = new WebSocket(`ws://127.0.0.1:${app.address().port}/api/collaboration`, { headers: { origin: 'https://example.test' } });
  try {
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'open', document: 'a.md' }));
    const [initial] = await once(socket, 'message');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(JSON.parse(initial).update, 'base64'));
    db.prepare('INSERT INTO history_snapshots (document_id, sender, content) VALUES (?, ?, ?)').run('a.md', 'old', 'x'.repeat(32 * 1024 * 1024 - 1));
    const vector = Y.encodeStateVector(doc);
    doc.getText('markdown').insert(1, 'b');
    const closed = once(socket, 'close');
    socket.send(JSON.stringify({ type: 'update', update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString('base64') }));
    const [code, reason] = await closed;
    assert.equal(code, 1008);
    assert.equal(reason.toString(), 'Snapshot storage limit');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collaboration_updates').get().n, 0);
  } finally {
    socket.terminate();
    await new Promise(resolve => app.close(resolve));
    db.close();
  }
});
