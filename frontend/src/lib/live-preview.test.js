// @ts-nocheck
import { test } from 'node:test';
import { deepStrictEqual, strictEqual, ok } from 'node:assert';
import { EditorState } from '@codemirror/state';
import { previewDecorations } from './live-preview.js';

function decorations(state, focused) {
	const result = [];
	previewDecorations(state, focused).between(0, state.doc.length, (from, to, value) => result.push([from, to, value.spec.class || 'hidden']));
	return result;
}

test('renders heading and emphasis without changing the Markdown source', () => {
	const source = '# Título\ntexto **fuerte** y *énfasis*';
	const state = EditorState.create({ doc: source });
	const ranges = decorations(state, false);
	ok(ranges.some(([, , name]) => name === 'md-heading-1'));
	ok(ranges.some(([, , name]) => name === 'md-strong'));
	ok(ranges.some(([, , name]) => name === 'md-emphasis'));
	ok(ranges.some(([from, to, name]) => from === 0 && to === 1 && name === 'md-header-mark'));
	strictEqual(ranges.filter(([, , name]) => name === 'hidden').length, 4);
	strictEqual(state.doc.toString(), source);
});

test('reveals markup on the focused selection line but leaves plain text alone', () => {
	const state = EditorState.create({ doc: '# Título\ntexto', selection: { anchor: 3 } });
	deepStrictEqual(decorations(state, true).filter(([, , name]) => name === 'hidden'), []);
	ok(decorations(state, false).some(([, , name]) => name === 'md-header-mark'));
	deepStrictEqual(decorations(EditorState.create({ doc: 'solo texto' }), false), []);
});
