const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const WebSocket = require('ws');

test('real login authorizes websocket operations until logout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dotn-ws-'));
  writeFileSync(join(dir, 'task.md'), 'hello');
  const env = { ...process.env, PORT: '18375', DATABASE_PATH: join(dir, 'db.sqlite'), TASKS_PATH: dir, SESSION_SECRET: 'a'.repeat(64), ADMIN_USER: 'admin', ADMIN_PASSWORD: 'a-long-password', APP_ORIGIN: 'http://localhost:5173' };
  const server = spawn(process.execPath, ['src/index.js'], { cwd: join(__dirname, '..'), env });
  const base = 'http://127.0.0.1:18375';
  const connect = headers => new WebSocket('ws://127.0.0.1:18375/api/collaboration', { headers });
  const rejected = async headers => {
    const ws = connect(headers);
    const [, response] = await once(ws, 'unexpected-response');
    assert.equal(response.statusCode, 403);
    response.resume();
  };
  let socket;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch(`${base}/api/auth/config`); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert.ok(ready);
    await rejected({ origin: env.APP_ORIGIN });
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: env.APP_ORIGIN }, body: JSON.stringify({ username: env.ADMIN_USER, password: env.ADMIN_PASSWORD }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    await rejected({ origin: 'https://evil.example', cookie });
    await rejected({ origin: env.APP_ORIGIN, cookie: `${cookie}tampered` });
    socket = connect({ origin: env.APP_ORIGIN, cookie });
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'open', document: 'task.md' }));
    assert.equal(JSON.parse((await once(socket, 'message'))[0]).type, 'sync');
    const snapshotUrl = `${base}/api/history/snapshots?document=task.md`;
    assert.equal((await fetch(snapshotUrl)).status, 401);
    const snapshots = await fetch(snapshotUrl, { headers: { cookie } });
    assert.equal(snapshots.status, 200);
    assert.equal((await snapshots.json()).snapshots.length, 1);
    assert.equal((await fetch(`${base}/api/history/snapshots?document=..%2Ftask.md`, { headers: { cookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie, origin: env.APP_ORIGIN } })).status, 204);
    assert.equal((await fetch(snapshotUrl, { headers: { cookie } })).status, 401);
    const closed = once(socket, 'close');
    socket.send(JSON.stringify({ type: 'save' }));
    assert.equal((await closed)[0], 1008);
    await rejected({ origin: env.APP_ORIGIN, cookie });
  } finally {
    socket?.terminate();
    server.kill();
    await once(server, 'exit');
    rmSync(dir, { recursive: true, force: true });
  }
});
