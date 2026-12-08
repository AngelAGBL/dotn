// @ts-nocheck
import { test } from 'node:test';
import { strictEqual } from 'node:assert';
import * as Y from 'yjs';
import { markdownEditorState } from './markdown-editor.js';

test('initializes the editor from the supplied Y.Text without modifying it', () => {
	const doc = new Y.Doc();
	const text = doc.getText('markdown');
	text.insert(0, '---\nid: test\n---\n# Title');
	const state = markdownEditorState(text);
	strictEqual(state.doc.toString(), text.toString());
	strictEqual(text.toString(), '---\nid: test\n---\n# Title');
	doc.destroy();
});
