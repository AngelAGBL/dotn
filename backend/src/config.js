function loadConfig() {
  const origin = process.env.APP_ORIGIN || 'http://localhost:5173';
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  return {
    origin, secret,
    dbPath: process.env.DATABASE_PATH || './data/users.sqlite',
    oidcEnabled: Boolean(process.env.OIDC_ISSUER && process.env.OIDC_CLIENT_ID && process.env.OIDC_CLIENT_SECRET)
  };
}

module.exports = { loadConfig };
