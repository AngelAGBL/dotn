const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('ultimate-express');
const { mountTasks, scanTasks } = require('../src/tasks');
const { DatabaseSync } = require('node:sqlite');
const { createCollaboration } = require('../src/realtime');
const { createTaskStore } = require('../src/tasks/store');

test('authenticated same-origin creation and safe conversion conflict', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-create-'));
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: req.get('x-user') }; next(); });
  mountTasks(app, { root, origin: 'http://example.test' });
  const server = await new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve(app)));
  const url = `http://127.0.0.1:${server.address().port}/api/tasks`;
  const post = (endpoint, body, headers = {}) => fetch(url + endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
  try {
    assert.equal((await post('', { title: 'Hello' })).status, 401);
    assert.equal((await post('', { title: 'Hello' }, { 'x-user': 'a' })).status, 403);
    const headers = { 'x-user': 'a', origin: 'http://example.test' };
    assert.equal((await post('', { title: 'Hello', path: '../escape' }, headers)).status, 400);
    const response = await post('', { title: 'Hello' }, headers);
    assert.equal(response.status, 201);
    const task = await response.json();
    assert.equal(scanTasks(root).tasks[0].id, task.id);
    assert.equal((await post('/convert', { path: task.path }, headers)).status, 409);
    assert.equal(scanTasks(root).tasks[0].id, task.id);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('conversion preserves task bytes and global dependencies and rejects collaborative state', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-convert-'));
  const db = new DatabaseSync(':memory:');
  const collaboration = createCollaboration({ db, taskStore: createTaskStore(root), authenticate: async () => 'alice' });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: 'alice' }; next(); });
  mountTasks(app, { root, origin: 'http://example.test', collaboration });
  const server = await new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve(app)));
  const post = file => fetch(`http://127.0.0.1:${server.address().port}/api/tasks/convert`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://example.test' },
    body: JSON.stringify({ path: file })
  });
  const content = '---\r\nid: first\r\ntitle: First\r\nstatus: completed\r\n---\r\n# Body\r\n';
  try {
    fs.writeFileSync(path.join(root, 'first.md'), content);
    fs.writeFileSync(path.join(root, 'second.md'), '---\nid: second\ntitle: Second\nstatus: pending\ndependencies: [first]\n---\n');
    assert.equal((await post('first.md')).status, 200);
    assert.equal(fs.readFileSync(path.join(root, 'first/index.md'), 'utf8'), content);
    assert.equal(fs.existsSync(path.join(root, 'first.md')), false);
    const result = scanTasks(root);
    assert.deepEqual(result.tasks.map(t => t.id).sort(), ['first', 'second']);
    assert.deepEqual(result.available.map(t => t.id), ['second']);
    assert.equal(result.tree.children[0].description, content);
    await collaboration.open('second.md', 'alice');
    assert.equal((await post('second.md')).status, 409);
    assert.ok(fs.existsSync(path.join(root, 'second.md')));
    fs.writeFileSync(path.join(root, 'third.md'), '---\nid: third\ntitle: Third\n---\n');
    fs.mkdirSync(path.join(root, 'third'));
    fs.writeFileSync(path.join(root, 'third/index.md'), 'existing');
    assert.equal((await post('third.md')).status, 409);
    assert.equal(fs.readFileSync(path.join(root, 'third/index.md'), 'utf8'), 'existing');
    assert.ok(fs.existsSync(path.join(root, 'third.md')));
    assert.equal((await post('../third.md')).status, 400);
    fs.rmSync(path.join(root, 'third'), { recursive: true });
    const originalUnlink = fs.unlinkSync;
    fs.unlinkSync = (...args) => {
      if (String(args[0]).endsWith('/third.md')) throw new Error('injected unlink failure');
      return originalUnlink(...args);
    };
    try {
      assert.equal((await post('third.md')).status, 409);
    } finally { fs.unlinkSync = originalUnlink; }
    assert.equal(fs.readFileSync(path.join(root, 'third.md'), 'utf8'), fs.readFileSync(path.join(root, 'third/index.md'), 'utf8'));
    fs.writeFileSync(path.join(root, 'fourth.md'), '---\nid: fourth\ntitle: Fourth\n---\n');
    fs.mkdirSync(path.join(root, 'fourth'));
    fs.writeFileSync(path.join(root, 'fourth/index.md'), 'old collaborative state');
    await collaboration.open('fourth/index.md', 'alice');
    fs.unlinkSync(path.join(root, 'fourth/index.md'));
    fs.rmdirSync(path.join(root, 'fourth'));
    fs.unlinkSync(path.join(root, 'third/index.md'));
    fs.rmdirSync(path.join(root, 'third'));
    assert.equal((await post('fourth.md')).status, 409);
    assert.ok(fs.existsSync(path.join(root, 'fourth.md')));
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
