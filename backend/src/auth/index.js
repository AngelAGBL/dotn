const argon2 = require('argon2');
const { Issuer, generators } = require('openid-client');
const { rateLimit } = require('express-rate-limit');

function mountAuth(app, { db, origin, oidcEnabled }) {
  const oidcClient = oidcEnabled
    ? Issuer.discover(process.env.OIDC_ISSUER).then(issuer => new issuer.Client({
        client_id: process.env.OIDC_CLIENT_ID, client_secret: process.env.OIDC_CLIENT_SECRET,
        redirect_uris: [`${origin}/api/auth/callback`], response_types: ['code']
      }))
    : null;
  if (oidcClient) oidcClient.catch(error => { console.error('OIDC discovery failed:', error.message); process.exit(1); });

  app.get('/api/auth/config', (req, res) => res.json({ local: true, oidc: oidcEnabled }));
  app.get('/api/auth/session', (req, res) => res.json({ user: req.session.user || null }));
  app.post('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false }), async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || username.length > 128 || password.length > 1024) return res.status(400).json({ error: 'Invalid input' });
    const user = db.prepare('SELECT password_hash FROM users WHERE username = ?').get(username);
    if (!user || !(await argon2.verify(user.password_hash, password))) return res.status(401).json({ error: 'Invalid credentials' });
    req.session.regenerate(err => {
      if (err) return res.status(500).end();
      req.session.user = username;
      req.session.save(error => error ? res.status(500).end() : res.json({ user: username }));
    });
  });
  app.post('/api/auth/logout', (req, res) => req.session.destroy(err => {
    if (err) return res.status(500).end();
    res.clearCookie('connect.sid');
    res.status(204).end();
  }));
  app.get('/api/auth/oidc', async (req, res) => {
    if (!oidcClient) return res.status(404).end();
    try {
      const client = await oidcClient;
      const verifier = generators.codeVerifier();
      const state = generators.state();
      const nonce = generators.nonce();
      req.session.oidc = { verifier, state, nonce };
      req.session.save(err => err ? res.status(500).end() : res.redirect(client.authorizationUrl({
        scope: 'openid profile email', state, nonce, code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256'
      })));
    } catch { res.status(500).send('OIDC unavailable'); }
  });
  app.get('/api/auth/callback', async (req, res) => {
    if (!oidcClient || !req.session.oidc) return res.status(400).send('Invalid login attempt');
    try {
      const client = await oidcClient;
      const { verifier, state, nonce } = req.session.oidc;
      delete req.session.oidc;
      const tokens = await client.callback(`${origin}/api/auth/callback`, client.callbackParams(req), { code_verifier: verifier, state, nonce });
      const claims = tokens.claims();
      req.session.regenerate(err => {
        if (err) return res.status(500).end();
        req.session.user = claims.preferred_username || claims.email || claims.sub;
        req.session.save(error => error ? res.status(500).end() : res.redirect('/'));
      });
    } catch { res.status(401).send('OIDC authentication failed'); }
  });
}

module.exports = { mountAuth };
