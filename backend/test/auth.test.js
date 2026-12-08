const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');

test('authentication modules expose composition interfaces', () => {
  assert.equal(typeof require('../src/auth').mountAuth, 'function');
  assert.equal(typeof require('../src/db').openDatabase, 'function');
  assert.equal(typeof require('../src/config').loadConfig, 'function');
});

test('local login rejects invalid credentials and creates a session for valid credentials', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dotn-auth-'));
  const env = { ...process.env, PORT: '18374', DATABASE_PATH: join(dir, 'db.sqlite'), SESSION_SECRET: 'a'.repeat(64), ADMIN_USER: 'admin', ADMIN_PASSWORD: 'a-long-password', APP_ORIGIN: 'http://localhost:5173' };
  const server = spawn(process.execPath, ['src/index.js'], { cwd: join(__dirname, '..'), env });
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch('http://localhost:18374/api/auth/config'); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, 'backend started');
    assert.deepEqual(await (await fetch('http://localhost:18374/api/auth/session')).json(), { user: null });
    const login = password => fetch('http://localhost:18374/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: env.APP_ORIGIN }, body: JSON.stringify({ username: 'admin', password }) });
    assert.equal((await login('wrong')).status, 401);
    const response = await login(env.ADMIN_PASSWORD);
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const session = await fetch('http://localhost:18374/api/auth/session', { headers: { cookie } });
    assert.equal((await session.json()).user, 'admin');
    assert.equal((await fetch('http://localhost:18374/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' })).status, 403);
    assert.equal((await fetch('http://localhost:18374/api/auth/logout', { method: 'POST', headers: { cookie, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch('http://localhost:18374/api/auth/logout', { method: 'POST', headers: { cookie, origin: env.APP_ORIGIN } })).status, 204);
    assert.deepEqual(await (await fetch('http://localhost:18374/api/auth/session', { headers: { cookie } })).json(), { user: null });
  } finally {
    server.kill();
    await once(server, 'exit');
    rmSync(dir, { recursive: true, force: true });
  }
});
