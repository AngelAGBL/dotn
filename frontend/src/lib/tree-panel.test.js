// @ts-nocheck
import { test } from 'node:test';
import { strictEqual } from 'node:assert';
import { indexDocument, canLeaveTree, selectedTask } from './tree-panel.js';

test('selects the existing index document for root and nested trees', () => {
	strictEqual(indexDocument({ path: '', description: '' }), 'index.md');
	strictEqual(indexDocument({ path: 'a/b', description: '# descripción' }), 'a/b/index.md');
	strictEqual(indexDocument({ path: 'a', description: null }), null);
});

test('blocks leaving a tree with pending edits', () => {
	strictEqual(canLeaveTree([{ pending: true }]), false);
	strictEqual(canLeaveTree([{ pending: false }]), true);
});

test('selects only actual task nodes, not external dependencies', () => {
	const tasks = [{ id: 'one', path: 'one.md', title: 'One' }];
	strictEqual(selectedTask(tasks, 'one'), tasks[0]);
	strictEqual(selectedTask(tasks, 'external'), null);
});
