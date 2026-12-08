// @ts-nocheck
import { test } from 'node:test';
import { deepStrictEqual, ok } from 'node:assert';
import { dependencyGraph } from './graph.js';

test('represents dependencies as arrows from prerequisite to task, including unknown IDs', () => {
	const { nodes, edges } = dependencyGraph([
		{ id: 'a', title: 'Primera', dependencies: ['b', 'missing', 'b'] },
		{ id: 'b', title: 'Segunda' }
	]);
	deepStrictEqual(nodes.map((node) => node.id), ['a', 'b', 'missing']);
	deepStrictEqual(nodes.map((node) => node.data.label), ['Primera', 'Segunda', 'missing (fuera del árbol)']);
	deepStrictEqual(edges.map(({ source, target }) => [source, target]), [['b', 'a'], ['missing', 'a']]);
});

test('places final incomplete tasks above their dependencies, including branches and cycles', () => {
	const { nodes } = dependencyGraph([
		{ id: 'a', title: 'Final', status: 'pending', dependencies: ['b', 'c'] },
		{ id: 'b', title: 'Prerequisite', status: 'in-progress', dependencies: ['d'] },
		{ id: 'c', title: 'Other', status: 'pending', dependencies: ['d'] },
		{ id: 'd', title: 'Done', status: 'completed' },
		{ id: 'x', title: 'Cycle', dependencies: ['y'] },
		{ id: 'y', title: 'Cycle', dependencies: ['x'] }
	]);
	const positions = new Map(nodes.map((node) => [node.id, node.position]));
	ok(positions.get('a').y < positions.get('b').y);
	ok(positions.get('a').y < positions.get('c').y);
	ok(positions.get('b').y < positions.get('d').y);
	ok(positions.get('c').y < positions.get('d').y);
	ok(positions.get('b').x !== positions.get('c').x);
	ok(positions.has('x') && positions.has('y'));
});

test('exposes task priority and a subtree only for a child tree index', () => {
	const { nodes } = dependencyGraph([
		{ id: 'a', title: 'Subtree', priority: 'critical', path: 'child/index.md' },
		{ id: 'b', title: 'Simple', path: 'b.md', dependencies: ['missing'] }
	], [{ path: 'child' }]);
	deepStrictEqual(nodes.find((node) => node.id === 'a').data, { label: 'Subtree', priority: 'critical', subtree: 'child' });
	deepStrictEqual(nodes.find((node) => node.id === 'b').data, { label: 'Simple', priority: null, subtree: null });
	deepStrictEqual(nodes.find((node) => node.id === 'missing').data, { label: 'missing (fuera del árbol)', priority: null, subtree: null });
});

test('shows child trees even when their index is a plain description', () => {
	const { nodes } = dependencyGraph([{ id: 'a', title: 'Task', path: 'a.md' }], [{ path: 'launch' }]);
	const subtree = nodes.find((node) => node.data.subtree === 'launch');
	ok(subtree);
	deepStrictEqual(subtree.data.label, 'launch');
});
