const { createSnapshotHistory } = require('./snapshots');

function mountHistory(app, { db, authenticate }) {
  const snapshots = typeof authenticate === 'function' ? createSnapshotHistory({ db, authenticate }) : null;
  app.get('/api/history', (req, res) => {
    const user = req.session?.user;
    if (typeof user !== 'string' || !user) return res.status(401).json({ error: 'Authentication required' });
    try {
      const operations = db.prepare(`
        SELECT seq, document_id, sender, received_at FROM collaboration_updates
        WHERE sender = ? ORDER BY seq DESC LIMIT 100
      `).all(user).map(row => ({ ...row }));
      res.json({ operations });
    } catch {
      res.status(500).json({ error: 'History unavailable' });
    }
  });

  async function handleSnapshots(req, res, isDiff) {
    res.set('Cache-Control', 'no-store');
    const user = req.session?.user;
    if (typeof user !== 'string' || !user) return res.status(401).json({ error: 'Authentication required' });
    if (!snapshots) return res.status(503).json({ error: 'Document authorization unavailable' });
    const { document, from, to } = req.query;
    if (typeof document !== 'string' || !document || document.length > 1024 ||
        (isDiff && (typeof from !== 'string' || !/^[1-9]\d*$/.test(from) || !Number.isSafeInteger(Number(from)) ||
                    typeof to !== 'string' || !/^[1-9]\d*$/.test(to) || !Number.isSafeInteger(Number(to))))) {
      return res.status(400).json({ error: 'Invalid request' });
    }
    try {
      if (isDiff) return res.json({ diff: await snapshots.diff(document, user, Number(from), Number(to)) });
      return res.json({ snapshots: await snapshots.list(document, user) });
    } catch (error) {
      if (error.message === 'Unauthorized') return res.status(403).json({ error: 'Forbidden' });
      if (error.message === 'Snapshot not found') return res.status(404).json({ error: 'Snapshot not found' });
      return res.status(500).json({ error: 'History unavailable' });
    }
  }
  app.get('/api/history/snapshots', (req, res) => handleSnapshots(req, res, false));
  app.get('/api/history/snapshots/diff', (req, res) => handleSnapshots(req, res, true));
}

module.exports = { mountHistory, createSnapshotHistory };
