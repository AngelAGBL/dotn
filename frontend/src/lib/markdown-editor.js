import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { yCollab } from 'y-codemirror.next';
import { livePreview } from './live-preview.js';

/** @param {import('yjs').Text} text */
export function markdownEditorState(text) {
	return EditorState.create({
		doc: text.toString(),
		extensions: [
			markdown(),
			livePreview,
			keymap.of(defaultKeymap),
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ 'aria-label': 'Editor Markdown' }),
			yCollab(text, null)
		]
	});
}
