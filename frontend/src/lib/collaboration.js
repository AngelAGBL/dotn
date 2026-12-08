import * as Y from 'yjs';

/** @param {Uint8Array} bytes */
function encode(bytes) {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/** @param {string} value */
function decode(value) {
	return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

/** @param {string} path
 * @param {{Socket?: typeof WebSocket, url?: string}} [options]
 */
export function createCollaboration(path, options = {}) {
	const doc = new Y.Doc();
	const text = doc.getText('markdown');
	const Socket = options.Socket || WebSocket;
	const url = options.url || `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/collaboration`;
	/** @type {WebSocket} */
	let socket;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let saveTimer;
	/** @type {string[]} */
	const queue = [];
	/** @type {Set<() => void>} */
	const listeners = new Set();
	let status = 'connecting', ready = false, synced = false, inflight = false, saving = false, dirty = false, saveReady = false, conflict = false, closed = false, snapshotLimit = false;
	const notify = () => listeners.forEach((listener) => listener());
	/** @param {string} next */
	function setStatus(next) { status = next; notify(); }
	function sendNext() {
		if (!synced || inflight || saving || conflict) return;
		if (queue.length) {
			inflight = true;
			socket.send(JSON.stringify({ type: 'update', update: queue[0] }));
		} else if (dirty && saveReady) {
			saving = true;
			dirty = false;
			saveReady = false;
			socket.send(JSON.stringify({ type: 'save' }));
		}
	}
	doc.on('update', (update, origin) => {
		if (origin === 'remote') return;
		queue.push(encode(update));
		saveReady = false;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => { saveReady = true; sendNext(); }, 1000);
		setStatus(snapshotLimit ? 'snapshot-limit' : conflict ? 'conflict' : 'pending');
		sendNext();
	});
	function connect() {
		if (closed) return;
		socket = new Socket(url);
		socket.onopen = () => socket.send(JSON.stringify({ type: 'open', document: path }));
		socket.onmessage = (event) => {
			try {
				const message = JSON.parse(event.data);
				if (message.type === 'sync') {
					Y.applyUpdate(doc, decode(message.update), 'remote');
					if (message.conflict === true) conflict = true;
					synced = true;
					ready = true;
					setStatus(conflict ? 'conflict' : queue.length || dirty ? 'pending' : 'connected');
					sendNext();
				} else if (message.type === 'update') {
					Y.applyUpdate(doc, decode(message.update), 'remote');
				} else if (message.type === 'ack' && inflight) {
					queue.shift();
					inflight = false;
					dirty = true;
					sendNext();
				} else if (message.type === 'save' && saving) {
					saving = false;
					if (message.status === 'conflict') {
						conflict = true;
						setStatus('conflict');
					} else if (message.status === 'saved') {
						setStatus(queue.length || dirty ? 'pending' : 'saved');
						sendNext();
					} else socket.close();
				}
			} catch { socket.close(); }
		};
		socket.onclose = (event) => {
			synced = false;
			inflight = false;
			if (saving) { dirty = true; saveReady = true; }
			saving = false;
			if (!closed) {
				snapshotLimit = event?.code === 1008 && event.reason === 'Snapshot storage limit';
				setStatus(snapshotLimit ? 'snapshot-limit' : conflict ? 'conflict' : 'disconnected');
				if (!snapshotLimit) timer = setTimeout(connect, 1500);
			}
		};
	}
	connect();
	return {
		text,
		get ready() { return ready; },
		get status() { return status; },
		get pending() { return queue.length > 0 || dirty || saving || conflict; },
		/** @param {() => void} listener */
		subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
		destroy() { closed = true; clearTimeout(timer); clearTimeout(saveTimer); socket.close(); doc.destroy(); listeners.clear(); }
	};
}
