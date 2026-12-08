const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createSnapshotHistory } = require('../src/history/snapshots');

test('stores future snapshots and compares exact lines only with document authorization', async () => {
  const db = new DatabaseSync(':memory:');
  const history = createSnapshotHistory({
    db, authenticate: async (credential, document, action) =>
      credential === 'allowed' && document === 'task.md' ? 'alice' : null
  });
  try {
    const first = await history.record('task.md', 'allowed', 'one\nold\nlast');
    const second = await history.record('task.md', 'allowed', 'one\nnew\nlast\n');
    assert.deepEqual(await history.diff('task.md', 'allowed', first, second), [
      { type: 'equal', lines: ['one\n'] },
      { type: 'removed', lines: ['old\n', 'last'] },
      { type: 'added', lines: ['new\n', 'last\n'] }
    ]);
    await assert.rejects(history.diff('task.md', 'denied', first, second), /Unauthorized/);
    await assert.rejects(history.record('task.md', 'denied', 'secret'), /Unauthorized/);
    await assert.rejects(history.diff('other.md', 'allowed', first, second), /Unauthorized/);
    await assert.rejects(history.diff('task.md', 'allowed', first, 999), /Snapshot not found/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history_snapshots').get().n, 2);
  } finally {
    db.close();
  }
});

test('does not compare snapshots from another document and preserves transaction rollback', async () => {
  const db = new DatabaseSync(':memory:');
  const history = createSnapshotHistory({ db, authenticate: async () => 'alice' });
  try {
    const empty = await history.record('one.md', 'credential', '');
    const other = await history.record('two.md', 'credential', 'private');
    await assert.rejects(history.diff('one.md', 'credential', empty, other), /Snapshot not found/);
    assert.deepEqual(await history.diff('one.md', 'credential', empty, empty), []);
    db.exec('BEGIN');
    await history.record('one.md', 'credential', 'rolled back');
    db.exec('ROLLBACK');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history_snapshots').get().n, 2);
    await assert.rejects(history.record('one.md', 'credential', 'x'.repeat(8 * 1024 * 1024 + 1)), /Invalid snapshot/);
  } finally {
    db.close();
  }
});
