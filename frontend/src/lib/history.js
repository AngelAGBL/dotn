/** @typedef {{seq: number, document_id: string, sender: string, received_at: string}} Operation */
/** @typedef {{id: number, sender: string, created_at: string}} Snapshot */
/** @typedef {{type: 'equal'|'removed'|'added', lines: string[]}} DiffPart */

/** @param {typeof fetch} [fetcher] @returns {Promise<Operation[]>} */
export async function fetchHistory(fetcher = fetch) {
	const response = await fetcher('/api/history');
	if (!response.ok) throw new Error('History unavailable');
	return (await response.json()).operations;
}

/** @param {Operation[]} operations @param {string} path */
export function documentHistory(operations, path) {
	return operations.filter((operation) => operation.document_id === path);
}

/** @param {string} document @param {typeof fetch} [fetcher] @returns {Promise<Snapshot[]>} */
export async function fetchSnapshots(document, fetcher = fetch) {
	const query = new URLSearchParams({ document });
	const response = await fetcher(`/api/history/snapshots?${query}`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()).snapshots;
}

/** @param {string} document @param {number} from @param {number} to @param {typeof fetch} [fetcher] @returns {Promise<DiffPart[]>} */
export async function fetchSnapshotDiff(document, from, to, fetcher = fetch) {
	const query = new URLSearchParams({ document, from: String(from), to: String(to) });
	const response = await fetcher(`/api/history/snapshots/diff?${query}`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()).diff;
}
