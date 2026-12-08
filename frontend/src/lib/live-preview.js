import { markdownLanguage } from '@codemirror/lang-markdown';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';

/** @param {import('@codemirror/state').EditorState} state
 * @param {boolean} focused
 */
export function previewDecorations(state, focused) {
	/** @type {import('@codemirror/state').Range<import('@codemirror/view').Decoration>[]} */
	const ranges = [];
	const selections = state.selection.ranges;
	markdownLanguage.parser.parse(state.doc.toString()).iterate({
		enter(node) {
			const heading = /^ATXHeading([1-6])$/.exec(node.name);
			const style = heading ? `md-heading-${heading[1]}` : node.name === 'StrongEmphasis' ? 'md-strong' : node.name === 'Emphasis' ? 'md-emphasis' : '';
			if (style && node.from < node.to) ranges.push(Decoration.mark({ class: style }).range(node.from, node.to));
			if (node.name === 'HeaderMark') {
				ranges.push(Decoration.mark({ class: 'md-header-mark' }).range(node.from, node.to));
				return;
			}
			if (node.name !== 'EmphasisMark') return;
			const line = state.doc.lineAt(node.from);
			const active = focused && selections.some((selection) => selection.from <= line.to && selection.to >= line.from);
			if (!active) ranges.push(Decoration.replace({}).range(node.from, node.to));
		}
	});
	return Decoration.set(ranges, true);
}

export const livePreview = [
	ViewPlugin.fromClass(class {
		/** @param {EditorView} view */
		constructor(view) { this.decorations = previewDecorations(view.state, view.hasFocus); }
		/** @param {import('@codemirror/view').ViewUpdate} update */
		update(update) {
			if (update.docChanged || update.selectionSet || update.focusChanged) {
				this.decorations = previewDecorations(update.state, update.view.hasFocus);
			}
		}
	}, { decorations: (plugin) => plugin.decorations }),
	EditorView.baseTheme({
		'.md-heading-1': { fontSize: '1.8em', fontWeight: 'bold' },
		'.md-heading-2': { fontSize: '1.5em', fontWeight: 'bold' },
		'.md-heading-3': { fontSize: '1.3em', fontWeight: 'bold' },
		'.md-heading-4, .md-heading-5, .md-heading-6, .md-strong': { fontWeight: 'bold' },
		'.md-header-mark': { color: '#858b96' },
		'.md-emphasis': { fontStyle: 'italic' }
	})
];
