const { WebSocketServer } = require('ultimate-ws');
const { createCollaboration } = require('./index');

function mountCollaboration({ app, db, origin, taskStore, authenticate }) {
  const service = createCollaboration({ db, taskStore, authenticate });
  const peers = new Set();
  const server = new WebSocketServer({
    server: app, path: '/api/collaboration', maxPayload: 1400000,
    maxBackpressure: 1400000, closeOnBackpressureLimit: true,
    handleUpgrade: async request => {
      const headers = { ...request.headers };
      let user;
      try {
        if (headers.origin === origin) user = await authenticate(headers, null, 'connect');
      } catch {}
      if (request.finished) return false;
      if (typeof user !== 'string' || !user) {
        request.res.cork(() => request.res.writeStatus('403 Forbidden').end());
        return false;
      }
      return ws => {
        const peer = { ws, headers, document: null, pending: Promise.resolve(), queued: 0, bytes: 0, closed: false };
        peers.add(peer);
        ws.on('close', () => { peer.closed = true; peers.delete(peer); });
        ws.on('error', () => peers.delete(peer));
        ws.on('message', (data, binary) => {
          if (binary) return ws.close(1003, 'JSON required');
          if (peer.closed) return;
          if (peer.queued >= 16 || peer.bytes + data.length > 2800000) {
            peer.closed = true;
            return ws.close(1008, 'Queue limit');
          }
          peer.queued++;
          peer.bytes += data.length;
          peer.pending = peer.pending.then(async () => {
            if (peer.closed) return;
            const message = JSON.parse(data.toString());
            if (message.type === 'open' && peer.document === null) {
              const update = await service.open(message.document, headers);
              if (peer.closed) return;
              peer.document = message.document;
              ws.send(JSON.stringify({ type: 'sync', update: Buffer.from(update).toString('base64'), conflict: update.conflict }));
            } else if (message.type === 'update' && peer.document) {
              if (typeof message.update !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(message.update)) throw new Error('Invalid update');
              const update = Buffer.from(message.update, 'base64');
              await service.update(peer.document, headers, update);
              if (peer.closed) return;
              ws.send(JSON.stringify({ type: 'ack' }));
              for (const other of peers) {
                if (other !== peer && other.document === peer.document) {
                  try {
                    await service.open(other.document, other.headers);
                    other.ws.send(JSON.stringify({ type: 'update', update: message.update }));
                  } catch { other.ws.close(1008, 'Unauthorized'); }
                }
              }
            } else if (message.type === 'save' && peer.document) {
              const result = await service.save(peer.document, headers);
              if (peer.closed) return;
              ws.send(JSON.stringify({ type: 'save', ...result }));
            } else {
              throw new Error('Invalid message');
            }
          }).catch(error => { if (!peer.closed) { peer.closed = true; ws.close(1008, error.message === 'Snapshot storage limit' ? 'Snapshot storage limit' : 'Request rejected'); } })
            .finally(() => { peer.queued--; peer.bytes -= data.length; });
        });
      };
    }
  });
  return { server, service };
}

module.exports = { mountCollaboration };
