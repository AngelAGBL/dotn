const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const express = require('ultimate-express');
const { mountHistory, createSnapshotHistory } = require('../src/history');

test('snapshot HTTP API authorizes each document and returns only its own diffs', async () => {
  const db = new DatabaseSync(':memory:');
  const authenticate = async (user, document) => user === 'alice' && document === 'one.md' ? user : null;
  const snapshots = createSnapshotHistory({ db, authenticate });
  const first = await snapshots.record('one.md', 'alice', 'old\n');
  const second = await snapshots.record('one.md', 'alice', 'new\n');
  const app = express();
  app.use((req, res, next) => { req.session = { user: req.get('x-test-user') }; next(); });
  mountHistory(app, { db, authenticate });
  const server = await new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve(app)));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/history/snapshots`;
    const get = (query, user) => fetch(`${base}${query}`, { headers: user ? { 'x-test-user': user } : {} });
    assert.equal((await get('?document=one.md')).status, 401);
    assert.equal((await get('?document=one.md', 'bob')).status, 403);
    const list = await get('?document=one.md', 'alice');
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).snapshots.map(row => row.id), [second, first]);
    const diff = await get(`/diff?document=one.md&from=${first}&to=${second}`, 'alice');
    assert.equal(diff.status, 200);
    assert.deepEqual((await diff.json()).diff, [
      { type: 'removed', lines: ['old\n'] }, { type: 'added', lines: ['new\n'] }
    ]);
    assert.equal((await get(`/diff?document=one.md&from=${first}&to=${second}`, 'bob')).status, 403);
    assert.equal((await get(`/diff?document=other.md&from=${first}&to=${second}`, 'alice')).status, 403);
    assert.equal((await get('/diff?document=one.md&from=1&to=999', 'alice')).status, 404);
    assert.equal((await get('/diff?document=one.md&from=1x&to=2', 'alice')).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('snapshot routes fail closed when document authorization is not configured', async () => {
  const db = new DatabaseSync(':memory:');
  const app = express();
  app.use((req, res, next) => { req.session = { user: 'alice' }; next(); });
  mountHistory(app, { db });
  const server = await new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve(app)));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/history/snapshots?document=one.md`);
    assert.equal(res.status, 503);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
