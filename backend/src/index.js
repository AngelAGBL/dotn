const express = require('ultimate-express');
const session = require('express-session');
const argon2 = require('argon2');
const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { mountAuth } = require('./auth');
const { mountTasks } = require('./tasks');
const { createTaskStore } = require('./tasks/store');
const { mountCollaboration } = require('./realtime/transport');
const { mountHistory } = require('./history');
const sessionRequire = require('node:module').createRequire(require.resolve('express-session'));
const cookie = sessionRequire('cookie');
const signature = sessionRequire('cookie-signature');

const app = express();
const { origin, secret, dbPath, oidcEnabled } = loadConfig();
const db = openDatabase(dbPath);
const store = new session.MemoryStore();
const taskRoot = process.env.TASKS_PATH || './tasks';
const taskStore = createTaskStore(taskRoot);

app.use(express.json({ limit: '8kb' }));
app.use(session({
  secret, store, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https://'), maxAge: 8 * 60 * 60 * 1000 }
}));
app.use((req, res, next) => {
  if (req.method === 'POST' && req.get('origin') !== origin) return res.status(403).json({ error: 'Origin not allowed' });
  next();
});
mountAuth(app, { db, origin, oidcEnabled });
const { service: collaboration } = mountCollaboration({
  app, db, origin, taskStore,
  authenticate: async headers => {
    const signed = cookie.parse(headers.cookie || '')['connect.sid'];
    if (!signed?.startsWith('s:')) return null;
    const id = signature.unsign(signed.slice(2), secret);
    if (!id) return null;
    const saved = await new Promise((resolve, reject) => store.get(id, (error, value) => error ? reject(error) : resolve(value)));
    if (!(new Date(saved?.cookie?.expires).getTime() > Date.now())) return null;
    return typeof saved.user === 'string' && saved.user ? saved.user : null;
  }
});
mountTasks(app, { root: taskRoot, origin, collaboration });
mountHistory(app, { db, authenticate: async (user, document) => {
  try { await taskStore.read(document); return user; } catch { return null; }
} });

async function start() {
  if (process.env.ADMIN_USER && process.env.ADMIN_PASSWORD && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    if (process.env.ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD must contain at least 12 characters');
    const hash = await argon2.hash(process.env.ADMIN_PASSWORD, { type: argon2.argon2id });
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(process.env.ADMIN_USER, hash);
  }
  app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Backend listening'));
}
start().catch(error => { console.error(error); process.exit(1); });
