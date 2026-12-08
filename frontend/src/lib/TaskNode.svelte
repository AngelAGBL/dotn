<script>
	import { Handle, Position } from '@xyflow/svelte';

	/** @type {{ data: { label: string, priority: string | null, subtree: string | null, onOpen: (path: string) => void } }} */
	let { data } = $props();
	/** @type {Record<string, string>} */
	const names = { critical: 'Crítica', high: 'Alta', medium: 'Media', low: 'Baja' };
</script>

<Handle type="target" position={Position.Bottom} />
<div class="node">
	<span class="label">{data.label}</span>
	{#if data.priority}
		<span class="priority priority-text" data-priority={data.priority} title={`Prioridad ${names[data.priority] || data.priority}`} aria-label={`Prioridad ${names[data.priority] || data.priority}`}>{names[data.priority] || data.priority}</span>
	{/if}
	{#if data.subtree}
		<button class="subtree nodrag nopan" aria-label={`Abrir árbol de ${data.label}`} title="Abrir subárbol" onclick={(event) => { event.stopPropagation(); if (data.subtree) data.onOpen(data.subtree); }}>
			<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4v12a3 3 0 0 0 3 3h3M5 8h6M15 5h4v4h-4zM15 15h4v4h-4zM11 8h4M11 19h4"/></svg>
		</button>
	{/if}
</div>
<Handle type="source" position={Position.Top} />

<style>
	.node { position: relative; min-width: 170px; max-width: 210px; min-height: 74px; padding: 30px 36px 12px 12px; border-radius: 9px; border: 1px solid #c9ced8; background: #fff; color: #202127; text-align: left; box-shadow: 0 2px 8px #00000012; font-size: 13px; }
	.label { display: block; overflow-wrap: anywhere; }
	.priority { position: absolute; top: 7px; right: 8px; font-size: 10px; font-weight: 700; }
	.subtree { position: absolute; right: 7px; bottom: 6px; width: 25px; height: 25px; display: grid; place-items: center; padding: 3px; border: 0; border-radius: 4px; color: #5b46d6; background: transparent; cursor: pointer; }
	.subtree:hover, .subtree:focus-visible { background: #efedff; outline: 2px solid #7d6de0; }
	svg { width: 18px; height: 18px; }
	@media (prefers-color-scheme: dark) { .node { background: #25252b; color: #f1f1f3; border-color: #555660; } .subtree { color: #b7aaff; } .subtree:hover, .subtree:focus-visible { background: #34304d; } }
</style>
