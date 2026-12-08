/** @param {string} path
 * @param {typeof fetch} [fetcher]
 */
export async function fetchTasks(path, fetcher = fetch) {
	const response = await fetcher(path ? `/api/tasks?path=${encodeURIComponent(path)}` : '/api/tasks');
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return response.json();
}

/** @param {string} url
 * @param {object} body
 * @param {typeof fetch} fetcher
 */
async function postTask(url, body, fetcher) {
	const response = await fetcher(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(`HTTP ${response.status}${data.error ? `: ${data.error}` : ''}`);
	return data;
}

/** @param {string} title
 * @param {string} path
 * @param {typeof fetch} [fetcher]
 */
export function createTask(title, path, fetcher = fetch) {
	return postTask('/api/tasks', { title, path }, fetcher);
}

/** @param {string} path
 * @param {typeof fetch} [fetcher]
 */
export function convertTask(path, fetcher = fetch) {
	return postTask('/api/tasks/convert', { path }, fetcher);
}

/** @template {{status?: string}} T
 * @param {T[]} available
 * @param {string} status
 */
export function tasksByStatus(available, status) {
	return available.filter((task) => task.status === status);
}

/** @template {{status?: string, dependenciesComplete?: boolean}} T @param {T[]} tasks @param {boolean} showIncomplete */
export function kanbanColumns(tasks, showIncomplete) {
	const visible = tasks.filter((task) => showIncomplete || task.dependenciesComplete === true);
	return ['pending', 'in-progress', 'in-review', 'blocked', 'completed', 'cancelled']
		.map((status) => ({ status, tasks: tasksByStatus(visible, status) }))
		.filter((column) => column.tasks.length);
}

/** @template {{id: string, path: string}} T @param {T[]} tasks @param {{path: string, tasks: string[], children: {path: string}[]}} tree */
export function tasksInTree(tasks, tree) {
	const direct = new Set(tree.tasks);
	const children = new Set(tree.children.map((child) => `${child.path}/index.md`));
	const index = tree.path ? `${tree.path}/index.md` : 'index.md';
	return tasks.filter((task) => task.path !== index && (direct.has(task.id) || children.has(task.path)));
}
