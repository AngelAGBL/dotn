/** @param {{id: string, title: string, dependencies?: string[], priority?: string, path?: string}[]} tasks @param {{path: string}[]} [children] @param {boolean} [includeExternal] */
export function dependencyGraph(tasks, children = [], includeExternal = true) {
	const labels = new Map(tasks.map((task) => [task.id, task.title]));
	const taskById = new Map(tasks.map((task) => [task.id, task]));
	const childPaths = new Set(children.map((child) => child.path));
	/** @type {import('@xyflow/svelte').Edge[]} */
	const edges = [];
	for (const task of tasks) {
		for (const dependency of new Set(task.dependencies || [])) {
			if (!labels.has(dependency) && !includeExternal) continue;
			if (!labels.has(dependency)) labels.set(dependency, `${dependency} (fuera del árbol)`);
			edges.push({
				id: JSON.stringify([dependency, task.id]),
				source: dependency,
				target: task.id,
				markerEnd: { type: 'arrowclosed' }
			});
		}
	}
	const treeNodes = new Map();
	for (const child of children) {
		if (tasks.some((task) => task.path === `${child.path}/index.md`)) continue;
		let id = `tree:${child.path}`;
		while (labels.has(id)) id = `_${id}`;
		labels.set(id, child.path.split('/').at(-1) || child.path);
		treeNodes.set(id, child.path);
	}
	const remaining = new Map(Array.from(labels.keys(), (id) => [id, 0]));
	const levels = new Map(Array.from(labels.keys(), (id) => [id, 0]));
	for (const edge of edges) remaining.set(edge.source, (remaining.get(edge.source) ?? 0) + 1);
	const queue = Array.from(remaining, ([id, count]) => count === 0 ? id : null).filter((id) => id !== null);
	for (let i = 0; i < queue.length; i++) {
		const id = queue[i];
		for (const edge of edges) {
			if (edge.target !== id) continue;
			levels.set(edge.source, Math.max(levels.get(edge.source) ?? 0, (levels.get(id) ?? 0) + 1));
			remaining.set(edge.source, (remaining.get(edge.source) ?? 0) - 1);
			if (remaining.get(edge.source) === 0) queue.push(edge.source);
		}
	}
	const rows = new Map();
	const nodes = Array.from(labels, ([id, label]) => {
		const level = levels.get(id) ?? 0;
		const column = rows.get(level) || 0;
		rows.set(level, column + 1);
		const task = taskById.get(id);
		const subtree = task?.path?.endsWith('/index.md') ? task.path.slice(0, -'/index.md'.length) : null;
		return {
		id,
		type: 'task',
		data: { label, priority: task?.priority || null, subtree: treeNodes.get(id) || (subtree && childPaths.has(subtree) ? subtree : null) },
		position: { x: column * 260, y: level * 150 },
		sourcePosition: /** @type {import('@xyflow/svelte').Position} */ ('top'),
		targetPosition: /** @type {import('@xyflow/svelte').Position} */ ('bottom')
		};
	});
	return { nodes, edges };
}
