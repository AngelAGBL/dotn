const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');
const { createServer } = require('node:net');
const WebSocket = require('ws');

test('two authenticated clients synchronize, autosave and reconnect', { timeout: 20000 }, async () => {
  const dir = mkdtempSync('/tmp/opencode/dotn-collab-');
  const document = join(dir, 'task.md');
  writeFileSync(document, 'hello');
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = 'http://localhost:5173';
  const env = { PATH: process.env.PATH, HOME: dir, PORT: String(port), DATABASE_PATH: join(dir, 'db.sqlite'), TASKS_PATH: dir, SESSION_SECRET: 'a'.repeat(64), ADMIN_USER: 'admin', ADMIN_PASSWORD: 'a-long-password', APP_ORIGIN: origin };
  const server = spawn(process.execPath, ['src/index.js'], { cwd: join(__dirname, '..'), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const clients = [];
  const sockets = [];
  const waitFor = async predicate => {
    for (let i = 0; i < 150; i++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('timed out waiting for collaboration state');
  };
  try {
    await waitFor(async () => {
      try { return (await fetch(`${base}/api/auth/config`)).ok; } catch { return false; }
    });
    const { createCollaboration } = await import('../../frontend/src/lib/collaboration.js');
    for (let i = 0; i < 2; i++) {
      const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ username: env.ADMIN_USER, password: env.ADMIN_PASSWORD }) });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      class AuthenticatedSocket extends WebSocket {
        constructor(url) {
          super(url, { headers: { origin, cookie } });
          sockets[i] = this;
        }
      }
      clients.push(createCollaboration('task.md', { Socket: AuthenticatedSocket, url: `ws://127.0.0.1:${port}/api/collaboration` }));
    }
    await waitFor(() => clients.every(client => client.ready));
    assert.deepEqual(clients.map(client => client.text.toString()), ['hello', 'hello']);
    clients[0].text.insert(5, ' world');
    await waitFor(() => clients[1].text.toString() === 'hello world' && clients[0].status === 'saved');
    assert.equal(readFileSync(document, 'utf8'), 'hello world');
    sockets[1].terminate();
    await waitFor(() => clients[1].status === 'disconnected');
    clients[1].text.insert(11, ' offline');
    await waitFor(() => clients[1].status === 'saved' && clients[0].text.toString() === 'hello world offline');
    assert.equal(readFileSync(document, 'utf8'), 'hello world offline');
  } finally {
    clients.forEach(client => client.destroy());
    server.kill();
    if (server.exitCode === null && server.signalCode === null) await once(server, 'exit');
    rmSync(dir, { recursive: true, force: true });
  }
});
