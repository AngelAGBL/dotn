// @ts-nocheck
import { test } from 'node:test';
import { strictEqual, deepStrictEqual } from 'node:assert';
import { openEditorSession } from './editor-session.js';

test('uses the supplied document and disposes its transport once', () => {
	const doc = {};
	let closed = 0;
	const session = openEditorSession(() => ({ doc, destroy: () => closed++ }));
	strictEqual(session.doc, doc);
	session.destroy();
	session.destroy();
	strictEqual(closed, 1);
});

test('does not create a disconnected editable document without a provider', () => {
	deepStrictEqual(openEditorSession(null), null);
});
