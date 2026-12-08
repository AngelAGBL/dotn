const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTaskStore } = require('../src/tasks/store');

test('reads and atomically replaces existing Markdown documents', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'group'));
  fs.writeFileSync(path.join(root, 'group', 'index.md'), 'old', { mode: 0o640 });
  const store = createTaskStore(root);
  assert.equal(store.read('group/index.md'), 'old');
  store.write('group/index.md', 'nuevo\n');
  assert.equal(store.read('group/index.md'), 'nuevo\n');
  assert.equal(fs.statSync(path.join(root, 'group', 'index.md')).mode & 0o777, 0o640);
  assert.deepEqual(fs.readdirSync(path.join(root, 'group')), ['index.md']);
});

test('rejects traversal, missing files, symlinks and non-regular files', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'dir'));
  fs.writeFileSync(path.join(root, 'outside.md'), 'safe');
  fs.symlinkSync('outside.md', path.join(root, 'link.md'));
  fs.symlinkSync('.', path.join(root, 'linkdir'));
  fs.mkdirSync(path.join(root, 'directory.md'));
  const store = createTaskStore(root);
  for (const id of ['../outside.md', '/outside.md', 'dir/../outside.md', 'dir//x.md',
    'missing.md', 'link.md', 'linkdir/outside.md', 'directory.md', 'outside.txt', 'x\0.md']) {
    assert.throws(() => store.read(id), id);
    assert.throws(() => store.write(id, 'damage'), id);
  }
  assert.equal(fs.readFileSync(path.join(root, 'outside.md'), 'utf8'), 'safe');
  assert.equal(fs.existsSync(path.join(root, 'missing.md')), false);
});
