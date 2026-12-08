// @ts-nocheck
import { test } from 'node:test';
import { deepStrictEqual, strictEqual, rejects } from 'node:assert';
import { fetchTasks, tasksByStatus, createTask, convertTask, tasksInTree, kanbanColumns } from './tasks.js';

test('creates a task in the selected tree', async () => {
	let request;
	const fetcher = async (url, options) => {
		request = { url, ...options };
		return { ok: true, json: async () => ({ id: 'new', path: 'project/new.md' }) };
	};
	deepStrictEqual(await createTask('Nueva', 'project', fetcher), { id: 'new', path: 'project/new.md' });
	strictEqual(request.url, '/api/tasks');
	strictEqual(request.method, 'POST');
	deepStrictEqual(JSON.parse(request.body), { title: 'Nueva', path: 'project' });
});

test('conversion exposes the server conflict message and status', async () => {
	let request;
	const fetcher = async (url, options) => {
		request = { url, ...options };
		return { ok: false, status: 409, json: async () => ({ error: 'Conversion unavailable without collaboration coordination' }) };
	};
	await rejects(convertTask('project/task.md', fetcher), /409.*Conversion unavailable without collaboration coordination/);
	strictEqual(request.url, '/api/tasks/convert');
	deepStrictEqual(JSON.parse(request.body), { path: 'project/task.md' });
});

test('requests the root without path and a subtree with encoded path', async () => {
	const urls = [];
	const result = { tree: { path: '', description: null, children: [], tasks: [] }, tasks: [], available: [], errors: ['invalid'] };
	const fetcher = async (url) => { urls.push(url); return { ok: true, json: async () => result }; };
	strictEqual(await fetchTasks('', fetcher), result);
	await fetchTasks('proyecto/diseño', fetcher);
	deepStrictEqual(urls, ['/api/tasks', '/api/tasks?path=proyecto%2Fdise%C3%B1o']);
});

test('groups the backend available list without changing its priority order', () => {
	const available = [
		{ id: 'a', status: 'pending', priority: 'critical' },
		{ id: 'b', status: 'in-progress', priority: 'high' },
		{ id: 'c', status: 'pending', priority: 'low' }
	];
	deepStrictEqual(tasksByStatus(available, 'pending').map((task) => task.id), ['a', 'c']);
	deepStrictEqual(tasksByStatus(available, 'in-progress').map((task) => task.id), ['b']);
});

test('shows only direct tasks and immediate subtree tasks in a tree', () => {
	const tasks = [
		{ id: 'root', path: 'index.md' },
		{ id: 'one', path: 'one.md' },
		{ id: 'child', path: 'child/index.md' },
		{ id: 'nested', path: 'child/nested.md' },
		{ id: 'deep', path: 'child/deep/index.md' }
	];
	deepStrictEqual(tasksInTree(tasks, { path: '', tasks: ['root', 'one'], children: [{ path: 'child' }] }).map(t => t.id), ['one', 'child']);
});

test('filters incomplete dependencies and omits empty kanban columns', () => {
	const tasks = [
		{ id: 'a', status: 'pending', dependenciesComplete: true },
		{ id: 'b', status: 'blocked', dependenciesComplete: false },
		{ id: 'c', status: 'completed', dependenciesComplete: true }
	];
	deepStrictEqual(kanbanColumns(tasks, false).map(column => [column.status, column.tasks.map(task => task.id)]), [['pending', ['a']], ['completed', ['c']]]);
	deepStrictEqual(kanbanColumns(tasks, true).map(column => column.status), ['pending', 'blocked', 'completed']);
	deepStrictEqual(kanbanColumns([], false), []);
});
