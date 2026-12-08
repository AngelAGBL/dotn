const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const express = require('ultimate-express');
const { createCollaboration } = require('../src/realtime');
const { mountHistory } = require('../src/history');

test('history requires authentication and only returns the session user metadata', async () => {
  const db = new DatabaseSync(':memory:');
  createCollaboration({ db, taskStore: {}, authenticate: async () => null });
  const insert = db.prepare('INSERT INTO collaboration_updates (document_id, sender, update_blob) VALUES (?, ?, ?)');
  insert.run('alice.md', 'alice', Buffer.from('private alice content'));
  insert.run('bob.md', 'bob', Buffer.from('private bob content'));
  insert.run('shared.md', 'alice', Buffer.from('private shared content'));
  const app = express();
  app.use((req, res, next) => { req.session = { user: req.get('x-test-user') }; next(); });
  mountHistory(app, { db });
  const server = await new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve(app)));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/history`;
    const anonymous = await fetch(url);
    assert.equal(anonymous.status, 401);
    assert.deepEqual(await anonymous.json(), { error: 'Authentication required' });
    const alice = await (await fetch(url, { headers: { 'x-test-user': 'alice' } })).json();
    assert.deepEqual(alice.operations.map(row => [row.seq, row.document_id, row.sender]), [
      [3, 'shared.md', 'alice'], [1, 'alice.md', 'alice']
    ]);
    assert.ok(alice.operations.every(row => typeof row.received_at === 'string' && Object.keys(row).sort().join() === 'document_id,received_at,sender,seq'));
    const bob = await (await fetch(url, { headers: { 'x-test-user': 'bob' } })).json();
    assert.deepEqual(bob.operations.map(row => row.document_id), ['bob.md']);
    const nobody = await (await fetch(url, { headers: { 'x-test-user': 'nobody' } })).json();
    assert.deepEqual(nobody.operations, []);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
