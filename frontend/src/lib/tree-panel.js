/** @param {{path: string, description: string | null}} tree */
export function indexDocument(tree) {
	if (tree.description === null) return null;
	return tree.path ? `${tree.path}/index.md` : 'index.md';
}

/** @param {Iterable<{pending: boolean}>} sessions */
export function canLeaveTree(sessions) {
	return !Array.from(sessions).some((session) => session.pending);
}

/** @template {{id: string}} T @param {T[]} tasks @param {string} id @returns {T | null} */
export function selectedTask(tasks, id) {
	return tasks.find((task) => task.id === id) || null;
}
