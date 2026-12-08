<script>
	import { onMount, onDestroy } from 'svelte';
	import { fetchTasks, kanbanColumns, tasksInTree, createTask, convertTask } from './tasks.js';
	import { SvelteFlow, Background, Controls } from '@xyflow/svelte';
	import '@xyflow/svelte/style.css';
	import './priority.css';
	import { dependencyGraph } from './graph.js';
	import TaskNode from './TaskNode.svelte';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import { createCollaboration } from './collaboration.js';
	import { indexDocument, canLeaveTree, selectedTask } from './tree-panel.js';
	import { fetchHistory, documentHistory } from './history.js';
	import SnapshotHistory from './SnapshotHistory.svelte';

	/** @type {{ user: string, logout: () => void, editorProvider?: ((path: string) => ReturnType<typeof createCollaboration>) | null }} */
	let { user, logout, editorProvider = null } = $props();
	/** @type {Map<string, ReturnType<typeof createCollaboration>>} */
	const sessions = new Map();
	/** @param {string} documentPath */
	function getEditor(documentPath) {
		if (!sessions.has(documentPath)) sessions.set(documentPath, editorProvider ? editorProvider(documentPath) : createCollaboration(documentPath));
		return /** @type {ReturnType<typeof createCollaboration>} */ (sessions.get(documentPath));
	}
	function hasPending() {
		return !canLeaveTree(sessions.values());
	}
	function closeSession() {
		if (hasPending() && !window.confirm('Hay cambios sin guardar. ¿Cerrar sesión de todos modos?')) return;
		logout();
	}
	let view = $state('kanban');
	let path = $state('');
	/** @type {any[]} */
	let tasks = $state([]);
	/** @type {Record<string, number>} */
	const priorities = { critical: 4, high: 3, medium: 2, low: 1 };
	let orderedTasks = $derived([...tasks].sort((a, b) => (priorities[b.priority] || 0) - (priorities[a.priority] || 0)));
	let showIncompleteDependencies = $state(false);
	let columns = $derived(kanbanColumns(orderedTasks, showIncompleteDependencies));
	/** @type {{path: string, description: string | null, tasks: string[], children: {path: string}[]} | null} */
	let tree = $state(null);
	/** @type {string[]} */
	let taskErrors = $state([]);
	let error = $state('');
	let newTitle = $state('');
	let mutationPending = $state(false);
	/** @type {import('./history.js').Operation[]} */
	let history = $state([]);
	/** @type {string | null} */
	let historyPath = $state(null);
	let historyLoading = $state(false);
	let historyError = $state('');
	let visibleTasks = $derived.by(() => tree ? tasksInTree(tasks, tree) : []);
	let layout = $derived.by(() => dependencyGraph(visibleTasks, tree?.children, false));
	let graph = $derived(layout.nodes.map((node) => ({ ...node, data: { ...node.data, onOpen: openTree } })));
	let edges = $derived(layout.edges);
	const nodeTypes = { task: TaskNode };
	let indexPath = $derived(tree ? indexDocument(tree) : null);
	/** @type {string | null} */
	let editing = $state(null);
	let selected = $derived(tasks.find((task) => task.path === editing));
	let activeDocument = $derived(editing || indexPath);

	/** @param {string} [next] */
	async function load(next = path) {
		error = '';
		try {
			const data = await fetchTasks(next);
			if (next !== path && hasPending()) {
				error = 'Espera a que se guarden los cambios antes de cambiar de árbol.';
				return;
			}
			tasks = data.tasks;
			tree = data.tree;
			taskErrors = data.errors;
			if (next !== path) editing = null;
			path = data.tree.path;
		} catch {
			error = 'No se pudieron cargar las tareas.';
		}
	}

	/** @param {string} next */
	async function openTree(next) {
		if (hasPending()) {
			error = 'Espera a que se guarden los cambios antes de cambiar de árbol.';
			return;
		}
		await load(next);
	}

	async function addTask() {
		if (!newTitle.trim() || mutationPending) return;
		mutationPending = true;
		error = '';
		try {
			await createTask(newTitle.trim(), path);
			newTitle = '';
			await load();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'No se pudo crear la tarea.';
		} finally {
			mutationPending = false;
		}
	}

	/** @param {string} documentPath */
	async function convert(documentPath) {
		if (mutationPending) return;
		mutationPending = true;
		error = '';
		try {
			await convertTask(documentPath);
			await load();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'No se pudo convertir la tarea.';
		} finally {
			mutationPending = false;
		}
	}

	/** @param {string | null} [documentPath] */
	async function openHistory(documentPath = null) {
		historyPath = documentPath;
		view = 'history';
		historyLoading = true;
		historyError = '';
		history = [];
		try {
			history = await fetchHistory();
		} catch {
			historyError = 'No se pudo cargar el historial.';
		} finally {
			historyLoading = false;
		}
	}

	/** @param {string} documentPath */
	function toggleEditor(documentPath) {
		if (editing && sessions.get(editing)?.pending) {
			error = 'Espera a que se guarden los cambios antes de cerrar el editor.';
			return;
		}
		error = '';
		editing = documentPath;
	}

	/** @param {{node: {id: string}}} event */
	function selectNode({ node }) {
		const task = selectedTask(tasks, node.id);
		if (task) toggleEditor(task.path);
	}

	function selectTree() {
		if (editing && sessions.get(editing)?.pending) {
			error = 'Espera a que se guarden los cambios antes de cambiar de documento.';
			return;
		}
		error = '';
		editing = null;
	}

	onMount(() => {
		load();
		/** @param {BeforeUnloadEvent} event */
		const warn = (event) => { if (hasPending()) event.preventDefault(); };
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});
	onDestroy(() => { for (const session of sessions.values()) session.destroy(); });
</script>

<svelte:head><title>Tareas</title></svelte:head>
<div class="app">
	<header>
		<strong>Tareas</strong>
		<nav aria-label="Vistas">
			<button onclick={() => view = 'kanban'} aria-pressed={view === 'kanban'}>Kanban</button>
			<button onclick={() => view = 'tree'} aria-pressed={view === 'tree'}>Árbol</button>
			<button onclick={() => openHistory()} aria-pressed={view === 'history'}>Historial</button>
			<button onclick={() => view = 'profile'} aria-pressed={view === 'profile'}>Perfil</button>
		</nav>
		<button onclick={closeSession}>Cerrar sesión</button>
	</header>
	<main class:tree-view={view === 'tree'}>
		{#if error}<p role="alert">{error}</p>{/if}
		{#if taskErrors.length && (view === 'tree' || view === 'kanban')}
			<div role="alert"><strong>Problemas de validación:</strong><ul>{#each taskErrors as taskError}<li>{taskError}</li>{/each}</ul></div>
		{/if}
		{#if view === 'kanban'}
			<h1>Kanban</h1>
			<label class="kanban-filter">
				<input type="checkbox" role="switch" bind:checked={showIncompleteDependencies} />
				Mostrar tareas con dependencias incompletas
			</label>
			<div class="columns">
				{#each columns as column (column.status)}
					<section><h2>{column.status}</h2>
						{#each column.tasks as task (task.id)}
							<article><strong>{task.title}</strong><p>{task.id} · <span class="priority-text" data-priority={task.priority || 'low'}>{task.priority || 'low'}</span></p></article>
						{/each}
					</section>
				{/each}
			</div>
		{:else if view === 'tree'}
			<div class="tree-workspace">
				<aside class="task-panel" aria-label="Editor de tarea">
					<div class="task-details">
						<h2>{selected?.title || path.split('/').at(-1) || 'Raíz'}</h2>
						{#if activeDocument}
							{#key activeDocument}<MarkdownEditor path={activeDocument} provider={getEditor} />{/key}
						{:else}
							<p>Este árbol no tiene descripción.</p>
						{/if}
					</div>
				</aside>
				<div class="graph" aria-label="Grafo de dependencias">
					<div class="graph-tools">
						{#if path}<button onclick={() => openTree(path.split('/').slice(0, -1).join('/'))}>← Volver</button>{/if}
						<details><summary>Opciones</summary>
							<form onsubmit={(event) => { event.preventDefault(); addTask(); }}>
								<label class="sr-only" for="new-task-title">Título de la tarea</label>
								<input id="new-task-title" placeholder="Nueva tarea" bind:value={newTitle} required />
								<button type="submit" disabled={mutationPending || !tree}>Añadir</button>
							</form>
							{#if activeDocument}<button onclick={() => openHistory(activeDocument)}>Historial</button>{/if}
							{#if selected && editing !== indexPath}<button onclick={() => convert(selected.path)} disabled={mutationPending}>Convertir en árbol</button>{/if}
							{#each tree?.children ?? [] as child}<button onclick={() => openTree(child.path)}>{child.path.split('/').at(-1)} →</button>{/each}
						</details>
					</div>
					{#if graph.length}
						{#key path}
							<SvelteFlow nodes={graph} {edges} {nodeTypes} onnodeclick={selectNode} onpaneclick={selectTree} fitView nodesConnectable={false} deleteKey={null}>
								<Background />
								<Controls />
							</SvelteFlow>
						{/key}
					{:else}<p class="graph-empty">No hay tareas en este árbol. Añade una para comenzar.</p>{/if}
					<details class="graph-accessible"><summary>Seleccionar tarea</summary>
						<ul>{#each visibleTasks as task}<li><button onclick={() => toggleEditor(task.path)}>{task.title}</button></li>{/each}</ul>
					</details>
				</div>
			</div>
		{:else if view === 'history'}
			<h1>Historial</h1>
			<p>Últimas 100 operaciones propias; no incluye diferencias ni todos los cambios externos.</p>
			{#if historyPath}<p>Documento: {historyPath} <button onclick={() => openHistory()}>Ver todos</button></p>{/if}
			{#if historyPath}
				{#key historyPath}<SnapshotHistory document={historyPath} />{/key}
			{/if}
			{#if historyLoading}<p>Cargando historial…</p>
			{:else if historyError}<p role="alert">{historyError}</p>
			{:else}
				{#each historyPath ? documentHistory(history, historyPath) : history as operation (operation.seq)}
					<article><strong>{operation.document_id}</strong><p>{operation.sender} · {operation.received_at} UTC · #{operation.seq}</p></article>
				{:else}<p>No hay operaciones en los resultados.</p>{/each}
			{/if}
		{:else}
			<h1>Perfil</h1><p>Has iniciado sesión como <strong>{user}</strong>.</p>
		{/if}
	</main>
</div>

<style>
	.app {
		--surface: #fff;
		--canvas: #f7f7f8;
		--border: #e4e4e7;
		--muted: #5f606b;
		--accent: #5b46d6;
		--accent-soft: #efedff;
		min-height: 100vh;
		background: var(--canvas);
		color: #202127;
		font-family: Inter, ui-sans-serif, system-ui, sans-serif;
		line-height: 1.5;
	}
	header { position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap; align-items: center; gap: 1rem 2rem; padding: .85rem clamp(1rem, 3vw, 2rem); border-bottom: 1px solid var(--border); background: var(--surface); }
	header > strong { font-size: 1.05rem; letter-spacing: -.03em; }
	nav { display: flex; flex-wrap: wrap; gap: .25rem; flex: 1; }
	button { padding: .5rem .75rem; border: 1px solid var(--border); border-radius: .45rem; background: var(--surface); color: inherit; cursor: pointer; font: inherit; font-size: .875rem; font-weight: 500; }
	button:hover { border-color: var(--accent); color: var(--accent); }
	button:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	input { padding: .5rem .75rem; border: 1px solid var(--border); border-radius: .45rem; background: var(--surface); color: inherit; font: inherit; }
	input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	form { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-bottom: 1rem; }
	button:disabled { opacity: .55; cursor: not-allowed; }
	nav button { border-color: transparent; background: transparent; color: var(--muted); }
	button[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
	main { max-width: 1600px; margin: auto; padding: clamp(1rem, 3vw, 2.5rem); overflow-wrap: anywhere; }
	main.tree-view { max-width: none; margin: 0; padding: 0; }
	h1 { margin: 0 0 1.5rem; font-size: clamp(1.5rem, 3vw, 2rem); line-height: 1.2; letter-spacing: -.04em; }
	h2 { margin: 0 0 1rem; font-size: .95rem; letter-spacing: -.01em; }
	p { color: var(--muted); }
	.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 1rem; align-items: start; }
	.kanban-filter { display: flex; align-items: center; gap: .5rem; margin-bottom: 1rem; }
	.tree-workspace { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); min-height: calc(100vh - 4rem); overflow: hidden; background: var(--surface); }
	.task-panel { min-width: 0; padding: 1.25rem; border-right: 1px solid var(--border); font-size: 1rem; }
	.task-details { margin-top: .25rem; }
	.task-details h2 { font-size: 2.15rem; line-height: 1.15; }
	.task-details p { font-size: .95rem; }
	.graph-tools { position: absolute; top: .5rem; left: .5rem; z-index: 5; display: flex; align-items: start; gap: .5rem; }
	.graph-tools details { margin: 0; padding: .5rem; border: 1px solid var(--border); border-radius: .5rem; background: var(--surface); }
	.graph-tools details[open] { display: grid; gap: .5rem; }
	.graph-tools form { margin: .5rem 0; }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
	section { padding: 1rem; border: 1px solid var(--border); border-radius: .65rem; background: var(--surface); }
	.columns section { background: transparent; }
	article { margin-bottom: .75rem; padding: 1rem; border: 1px solid var(--border); border-radius: .55rem; background: var(--surface); box-shadow: 0 1px 2px #00000008; }
	article p { margin: .5rem 0 0; font-size: .8rem; }
	.graph { position: relative; min-width: 0; min-height: 620px; overflow: hidden; background: var(--canvas); }
	.graph-empty { padding: 2rem; }
	.graph-accessible { position: absolute; top: .5rem; right: .5rem; z-index: 5; max-height: 16rem; overflow: auto; padding: .5rem; border: 1px solid var(--border); border-radius: .5rem; background: var(--surface); }
	.graph-accessible ul { list-style: none; margin: .5rem 0 0; padding: 0; }
	details { margin-top: 1rem; }
	summary { cursor: pointer; font-weight: 500; }
	[role="alert"] { padding: .75rem 1rem; border: 1px solid #e8a6a6; border-radius: .5rem; background: #fff1f1; color: #8c2525; }
	@media (prefers-color-scheme: dark) {
		.app { --surface: #202024; --canvas: #17171a; --border: #39393f; --muted: #b0b0bb; --accent: #b7aaff; --accent-soft: #34304d; color: #f1f1f3; color-scheme: dark; }
		[role="alert"] { border-color: #824848; background: #392526; color: #ffc6c6; }
	}
	@media (max-width: 600px) {
		header { gap: .75rem; }
		nav { order: 3; flex-basis: 100%; }
		header > button { margin-left: auto; }
		.tree-workspace { grid-template-columns: 1fr; }
		.task-panel { border-right: 0; border-bottom: 1px solid var(--border); }
		.graph { min-height: 400px; }
	}
</style>
