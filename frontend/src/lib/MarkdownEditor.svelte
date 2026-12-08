<script>
	import { onMount } from 'svelte';
	import { EditorView } from '@codemirror/view';
	import { Compartment, StateEffect } from '@codemirror/state';
	import { markdownEditorState } from './markdown-editor.js';

	/**
	 * @type {{ path: string, provider: ((path: string) => ReturnType<typeof import('./collaboration.js').createCollaboration>) | null }}
	 */
	let { path, provider } = $props();
	/** @type {HTMLDivElement} */
	let container;
	let status = $state('Editor colaborativo no disponible.');

	onMount(() => {
		if (!provider) return;
		/** @type {EditorView | undefined} */
		let editor;
		/** @type {(() => void) | undefined} */
		let unsubscribe;
		try {
			const session = provider(path);
			if (!session) return;
			const editable = new Compartment();
			const update = () => {
				if (session.ready && !editor) {
					editor = new EditorView({ state: markdownEditorState(session.text), parent: container });
					editor.dispatch({ effects: StateEffect.appendConfig.of(editable.of(EditorView.editable.of(session.status !== 'conflict'))) });
				} else if (editor) {
					editor.dispatch({ effects: editable.reconfigure(EditorView.editable.of(session.status !== 'conflict')) });
				}
				status = ({
					connecting: 'Conectando…', disconnected: 'Desconectado; cambios pendientes en memoria.',
					connected: 'Conectado.', pending: 'Cambios pendientes de guardar.',
					saved: 'Guardado confirmado.', conflict: 'Conflicto: guardado detenido.',
					'snapshot-limit': 'Límite de almacenamiento de versiones alcanzado; guardado detenido. Los cambios pendientes permanecen en memoria.'
				})[session.status] || 'Estado no disponible.';
			};
			unsubscribe = session.subscribe(update);
			update();
		} catch {
			status = 'No se pudo abrir el editor colaborativo.';
			return;
		}
		return () => {
			editor?.destroy();
			unsubscribe?.();
		};
	});
</script>

{#if status !== 'Conectado.' && status !== 'Guardado confirmado.'}<p role="status">{status}</p>{/if}
<div class="editor" bind:this={container}></div>

<style>
	.editor :global(.cm-editor) { min-height: 12rem; background: transparent; color: inherit; font-size: 1rem; }
	.editor :global(.cm-scroller) { overflow: auto; }
	.editor :global(.cm-content) { caret-color: currentColor; }
	.editor :global(.cm-cursor) { border-left-color: currentColor !important; }
</style>
