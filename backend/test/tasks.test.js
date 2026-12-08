const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('ultimate-express');
const { scanTasks, mountTasks } = require('../src/tasks');

test('recursive trees, validation and actionable tasks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  try {
    fs.mkdirSync(path.join(root, 'nested'));
    fs.writeFileSync(path.join(root, 'index.md'), '# Root');
    fs.writeFileSync(path.join(root, 'nested/index.md'), '# Nested');
    const write = (file, yaml) => fs.writeFileSync(path.join(root, file), `---\n${yaml}\n---\nBody\n`);
    write('a.md', 'id: a\ntitle: A\nstatus: completed');
    write('nested/b.md', 'id: b\ntitle: B\nstatus: pending\npriority: high\ndependencies: [a]');
    write('c.md', 'id: c\ntitle: C\nstatus: pending');
    write('d.md', 'id: d\ntitle: D\nstatus: cancelled');
    write('e.md', 'id: e\ntitle: E\nstatus: pending\ndependencies: [d, missing]');
    write('f.md', 'id: f\ntitle: F\nstatus: pending\ndependencies: [g]');
    write('g.md', 'id: g\ntitle: G\nstatus: pending\ndependencies: [f]');
    write('parent.md', 'id: parent\ntitle: Parent\nstatus: pending');
    write('child.md', 'id: child\ntitle: Child\nstatus: cancelled\nparent: parent');
    write('dup.md', 'id: z\ntitle: Duplicate');
    write('dup2.md', 'id: z\ntitle: Duplicate');
    const result = scanTasks(root);
    assert.equal(result.tree.description, '# Root');
    assert.equal(result.tree.children[0].description, '# Nested');
    assert.deepEqual(result.available.map(t => t.id), ['b', 'c', 'parent']);
    assert.equal(result.tasks.find(t => t.id === 'b').dependenciesComplete, true);
    assert.equal(result.tasks.find(t => t.id === 'e').dependenciesComplete, false);
    assert.equal(result.tasks.find(t => t.id === 'f').dependenciesComplete, false);
    assert.ok(result.errors.some(e => e.includes('duplicate')));
    assert.ok(result.errors.some(e => e.includes('missing')));
    assert.ok(result.errors.some(e => e.includes('cycle')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('frontmatter must begin at the start of a task', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  try {
    fs.writeFileSync(path.join(root, 'bad.md'), 'not frontmatter\n---\nid: bad\ntitle: Bad\nstatus: pending\n---\n');
    const result = scanTasks(root);
    assert.equal(result.tasks.length, 0);
    assert.ok(result.errors.length);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('index markdown requires TaskMD metadata without altering its content', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  try {
    fs.writeFileSync(path.join(root, 'index.md'), '# Plain description');
    const result = scanTasks(root);
    assert.ok(result.errors.some(error => error.includes('index.md') && error.includes('frontmatter')));
    assert.equal(fs.readFileSync(path.join(root, 'index.md'), 'utf8'), '# Plain description');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('hard-linked task and index files are not read', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  try {
    fs.writeFileSync(path.join(outside, 'secret.md'), '---\nid: secret\ntitle: Secret\nstatus: pending\n---\nprivate');
    fs.linkSync(path.join(outside, 'secret.md'), path.join(root, 'task.md'));
    fs.linkSync(path.join(outside, 'secret.md'), path.join(root, 'index.md'));
    const result = scanTasks(root);
    assert.deepEqual(result.tasks, []);
    assert.equal(result.tree.description, null);
    assert.equal(result.errors.filter(error => error.includes('cannot read file')).length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('invalid tasks are not available and cannot satisfy dependencies', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  try {
    const write = (name, fields) => fs.writeFileSync(path.join(root, `${name}.md`), `---\nid: ${name}\ntitle: ${name}\n${fields}\n---\n`);
    write('bad-priority', 'status: pending\npriority: urgent');
    write('bad-effort', 'status: pending\neffort: huge');
    write('bad-parent', 'status: pending\nparent: missing');
    write('bad-dependency', 'status: completed\npriority: urgent');
    write('dependent', 'status: pending\ndependencies: [bad-dependency]');
    write('valid', 'status: pending');
    const result = scanTasks(root);
    assert.deepEqual(result.available.map(task => task.id), ['valid']);
    assert.ok(result.tasks.some(task => task.id === 'bad-priority'));
    assert.ok(result.errors.some(error => error.includes('invalid priority')));
    assert.ok(result.errors.some(error => error.includes('missing parent')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('authenticated API rejects traversal and symbolic links', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.md'), 'secret');
  fs.symlinkSync(outside, path.join(root, 'link'));
  const app = express();
  app.use((req, res, next) => { req.session = { user: req.get('x-test-user') }; next(); });
  mountTasks(app, { root });
  const server = await new Promise(resolve => {
    app.listen(0, '127.0.0.1', () => resolve(app));
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/tasks`;
    assert.equal((await fetch(url)).status, 401);
    const headers = { 'x-test-user': 'alice' };
    assert.equal((await fetch(`${url}?path=../outside`, { headers })).status, 400);
    assert.equal((await fetch(url, { headers })).status, 400);
    fs.unlinkSync(path.join(root, 'link'));
    fs.linkSync(path.join(outside, 'secret.md'), path.join(root, 'index.md'));
    assert.equal((await fetch(url, { headers })).status, 400);
    fs.unlinkSync(path.join(root, 'index.md'));
    fs.mkdirSync(path.join(root, 'nested'));
    fs.writeFileSync(path.join(root, 'nested', 'task.md'), '---\nid: a\ntitle: A\nstatus: pending\n---\n');
    const response = await fetch(`${url}?path=nested`, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).available.map(t => t.id), ['a']);
    assert.equal((await fetch(`${url}?path=missing`, { headers })).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
