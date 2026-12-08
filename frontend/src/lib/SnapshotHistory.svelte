<script>
	import { onMount } from 'svelte';
	import { fetchSnapshots, fetchSnapshotDiff } from './history.js';

	/** @type {{document: string}} */
	let { document } = $props();
	/** @type {import('./history.js').Snapshot[]} */
	let snapshots = $state([]);
	/** @type {import('./history.js').DiffPart[] | null} */
	let diff = $state(null);
	let from = $state('');
	let to = $state('');
	let loading = $state(true);
	let comparing = $state(false);
	let error = $state('');

	onMount(() => {
		let active = true;
		fetchSnapshots(document).then((result) => {
			if (!active) return;
			snapshots = result;
			if (result.length >= 2) {
				from = String(result[1].id);
				to = String(result[0].id);
			}
		}).catch((cause) => {
			if (active) error = `No se pudieron cargar las versiones: ${cause.message}`;
		}).finally(() => { if (active) loading = false; });
		return () => { active = false; };
	});

	async function compare() {
		comparing = true;
		error = '';
		diff = null;
		try {
			diff = await fetchSnapshotDiff(document, Number(from), Number(to));
		} catch (cause) {
			error = `No se pudieron cargar las diferencias: ${cause instanceof Error ? cause.message : 'error desconocido'}`;
		} finally {
			comparing = false;
		}
	}
</script>

<section aria-label="Versiones del documento">
	<h2>Versiones del documento</h2>
	<p>Solo se muestran versiones registradas; las operaciones anteriores no se reconstruyen.</p>
	{#if loading}
		<p>Cargando versiones…</p>
	{:else}
		{#if error}<p role="alert">{error}</p>{/if}
		{#if snapshots.length === 0 && !error}
			<p>No hay versiones registradas para este documento.</p>
		{:else if snapshots.length > 0}
			<ul>
				{#each snapshots as snapshot (snapshot.id)}
					<li>#{snapshot.id} · {snapshot.sender} · {snapshot.created_at} UTC</li>
				{/each}
			</ul>
			{#if snapshots.length >= 2}
				<form onsubmit={(event) => { event.preventDefault(); compare(); }}>
					<label for="snapshot-from">Desde</label>
					<select id="snapshot-from" bind:value={from}>
						{#each snapshots as snapshot (snapshot.id)}
							<option value={String(snapshot.id)}>#{snapshot.id} · {snapshot.created_at} · {snapshot.sender}</option>
						{/each}
					</select>
					<label for="snapshot-to">Hasta</label>
					<select id="snapshot-to" bind:value={to}>
						{#each snapshots as snapshot (snapshot.id)}
							<option value={String(snapshot.id)}>#{snapshot.id} · {snapshot.created_at} · {snapshot.sender}</option>
						{/each}
					</select>
					<button disabled={comparing}>Comparar versiones</button>
				</form>
				{#if comparing}<p>Cargando diferencias…</p>
				{:else if diff}
					<h3>Diferencias</h3>
					{#if diff.length === 0}<p>Ambas versiones están vacías.</p>{/if}
					<pre aria-label="Diferencias entre versiones">{#each diff as part}<span class:added={part.type === 'added'} class:removed={part.type === 'removed'}>{part.type === 'added' ? '+ ' : part.type === 'removed' ? '− ' : '  '}{part.lines.join('')}</span>{/each}</pre>
				{/if}
			{:else}
				<p>Se necesitan al menos dos versiones para comparar.</p>
			{/if}
		{/if}
	{/if}
</section>

<style>
	section { margin: 1rem 0; padding: 1rem; border: 1px solid var(--border); border-radius: .65rem; background: var(--surface); }
	h2 { margin: 0 0 1rem; font-size: .95rem; }
	form { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
	select, button { max-width: 100%; padding: .5rem; border: 1px solid var(--border); border-radius: .45rem; background: var(--surface); color: inherit; font: inherit; }
	button { cursor: pointer; }
	select:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	pre { overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
	pre span { display: block; }
	.added { background: #d8f5df; color: #155b28; }
	.removed { background: #ffe1e1; color: #822525; }
	@media (prefers-color-scheme: dark) {
		.added { background: #193c27; color: #baf4c9; }
		.removed { background: #492729; color: #ffcaca; }
	}
</style>
