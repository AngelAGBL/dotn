// @ts-nocheck
import { test } from 'node:test';
import { strictEqual, deepStrictEqual } from 'node:assert';
import * as Y from 'yjs';
import { createCollaboration } from './collaboration.js';

test('snapshot quota closure stops reconnecting and preserves pending edits', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example' });
	const doc = new Y.Doc();
	sockets[0].onmessage({ data: JSON.stringify({ type: 'sync', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') }) });
	session.text.insert(0, 'pendiente');
	sockets[0].onclose({ code: 1008, reason: 'Snapshot storage limit' });
	strictEqual(session.status, 'snapshot-limit');
	strictEqual(session.pending, true);
	session.text.insert(9, '!');
	strictEqual(session.status, 'snapshot-limit');
	strictEqual(session.text.toString(), 'pendiente!');
	t.mock.timers.tick(10000);
	strictEqual(sockets.length, 1);
	session.destroy();
	doc.destroy();
});

test('snapshot quota closure during save keeps acknowledged edits pending', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example' });
	const doc = new Y.Doc();
	sockets[0].onmessage({ data: JSON.stringify({ type: 'sync', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') }) });
	session.text.insert(0, 'guardando');
	sockets[0].onmessage({ data: '{"type":"ack"}' });
	t.mock.timers.tick(1000);
	strictEqual(sockets[0].sent.at(-1).type, 'save');
	sockets[0].onclose({ code: 1008, reason: 'Snapshot storage limit' });
	strictEqual(session.pending, true);
	strictEqual(session.status, 'snapshot-limit');
	strictEqual(session.text.toString(), 'guardando');
	t.mock.timers.tick(10000);
	strictEqual(sockets.length, 1);
	session.destroy();
	doc.destroy();
});

test('waits for sync, sends one update at a time and saves only after ACKs', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		readyState = 1;
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example/api/collaboration' });
	const ws = sockets[0];
	ws.onopen();
	deepStrictEqual(ws.sent, [{ type: 'open', document: 'a.md' }]);
	const doc = new Y.Doc();
	doc.getText('markdown').insert(0, 'original');
	ws.onmessage({ data: JSON.stringify({ type: 'sync', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') }) });
	strictEqual(session.text.toString(), 'original');
	session.text.insert(8, '1');
	session.text.insert(9, '2');
	strictEqual(ws.sent.filter((m) => m.type === 'update').length, 1);
	ws.onmessage({ data: '{"type":"ack"}' });
	strictEqual(ws.sent.filter((m) => m.type === 'update').length, 2);
	strictEqual(ws.sent.filter((m) => m.type === 'save').length, 0);
	ws.onmessage({ data: '{"type":"ack"}' });
	strictEqual(ws.sent.filter((m) => m.type === 'save').length, 0);
	t.mock.timers.tick(1000);
	strictEqual(ws.sent.at(-1).type, 'save');
	ws.onmessage({ data: '{"type":"save","status":"conflict"}' });
	strictEqual(session.status, 'conflict');
	session.destroy();
	doc.destroy();
});

test('debounces disk saves while continuing to synchronize edits', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example' });
	const doc = new Y.Doc();
	const ws = sockets[0];
	ws.onmessage({ data: JSON.stringify({ type: 'sync', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') }) });
	session.text.insert(0, 'a');
	ws.onmessage({ data: '{"type":"ack"}' });
	t.mock.timers.tick(700);
	session.text.insert(1, 'b');
	ws.onmessage({ data: '{"type":"ack"}' });
	t.mock.timers.tick(999);
	strictEqual(ws.sent.filter(message => message.type === 'save').length, 0);
	t.mock.timers.tick(1);
	strictEqual(ws.sent.filter(message => message.type === 'save').length, 1);
	session.destroy();
	doc.destroy();
});

test('replays the same unacknowledged update after reconnect and sync', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example/api/collaboration' });
	const doc = new Y.Doc();
	const sync = JSON.stringify({ type: 'sync', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') });
	sockets[0].onopen();
	sockets[0].onmessage({ data: sync });
	session.text.insert(0, 'local');
	const update = sockets[0].sent.at(-1);
	sockets[0].onclose();
	t.mock.timers.tick(1500);
	sockets[1].onopen();
	sockets[1].onmessage({ data: sync });
	deepStrictEqual(sockets[1].sent.at(-1), update);
	strictEqual(session.text.toString(), 'local');
	session.destroy();
	doc.destroy();
});

test('sync conflict blocks replay and save while retaining pending changes', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const sockets = [];
	class Socket {
		sent = [];
		constructor() { sockets.push(this); }
		send(value) { this.sent.push(JSON.parse(value)); }
		close() {}
	}
	const session = createCollaboration('a.md', { Socket, url: 'ws://example' });
	const doc = new Y.Doc();
	const encoded = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
	sockets[0].onopen();
	sockets[0].onmessage({ data: JSON.stringify({ type: 'sync', update: encoded }) });
	session.text.insert(0, 'pending');
	sockets[0].onclose();
	t.mock.timers.tick(1500);
	sockets[1].onopen();
	sockets[1].onmessage({ data: JSON.stringify({ type: 'sync', update: encoded, conflict: true }) });
	strictEqual(session.status, 'conflict');
	strictEqual(session.pending, true);
	strictEqual(session.text.toString(), 'pending');
	deepStrictEqual(sockets[1].sent, [{ type: 'open', document: 'a.md' }]);
	session.text.insert(7, '!');
	strictEqual(session.status, 'conflict');
	strictEqual(sockets[1].sent.length, 1);
	session.destroy();
	doc.destroy();
});
