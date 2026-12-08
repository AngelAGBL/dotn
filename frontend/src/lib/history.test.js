// @ts-nocheck
import { test } from 'node:test';
import { deepStrictEqual, rejects } from 'node:assert';
import { fetchHistory, documentHistory, fetchSnapshots, fetchSnapshotDiff } from './history.js';

test('requests document snapshots and diffs with encoded parameters', async () => {
	const urls = [];
	const snapshots = [{ id: 2, sender: 'ana', created_at: '2026-12-07 12:00:00' }];
	const diff = [{ type: 'added', lines: ['<script>alert(1)</script>\n'] }];
	const fetcher = async (url) => {
		urls.push(url);
		return { ok: true, json: async () => url.includes('/diff?') ? { diff } : { snapshots } };
	};
	deepStrictEqual(await fetchSnapshots('a/niño &.md', fetcher), snapshots);
	deepStrictEqual(await fetchSnapshotDiff('a/niño &.md', 1, 2, fetcher), diff);
	deepStrictEqual(urls, [
		'/api/history/snapshots?document=a%2Fni%C3%B1o+%26.md',
		'/api/history/snapshots/diff?document=a%2Fni%C3%B1o+%26.md&from=1&to=2'
	]);
});

test('reports snapshot service errors', async () => {
	const fetcher = async () => ({ ok: false, status: 503 });
	await rejects(fetchSnapshots('a.md', fetcher), /503/);
	await rejects(fetchSnapshotDiff('a.md', 1, 2, fetcher), /503/);
});

test('reads operations and filters by exact document ID without reordering', async () => {
	const operations = [
		{ seq: 3, document_id: 'a/index.md', sender: 'ana', received_at: '2026-12-07 12:00:00' },
		{ seq: 2, document_id: 'b/index.md', sender: 'ana', received_at: '2026-12-07 11:00:00' },
		{ seq: 1, document_id: 'a/index.md', sender: 'ana', received_at: '2026-12-07 10:00:00' }
	];
	const result = await fetchHistory(async () => ({ ok: true, json: async () => ({ operations }) }));
	deepStrictEqual(documentHistory(result, 'a/index.md'), [operations[0], operations[2]]);
});
