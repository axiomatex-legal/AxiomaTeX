import test from 'node:test';
import assert from 'node:assert/strict';
import {createGraphBuilder, graphFromNotes} from '../app/src/main/assets/core.mjs';
import {GraphView} from '../app/src/main/assets/graph.mjs';

const notes = () => [
  {id:'pdf', title:'Source paper', kind:'pdf', source:''},
  {id:'a', title:'Annotation', kind:'annotation', pdfAnnotation:{documentId:'pdf'}, source:'[[First concept]] [[first concept|alias]]'},
  {id:'b', title:'First concept', source:'[[Second concept]]'},
  {id:'c', title:'Second concept', source:'[[Unwritten]]'},
];

test('graph builder caches source and retains identity for non-link text and aliases', () => {
  const builder = createGraphBuilder(), vault = notes();
  const first = builder.update(vault);
  assert.equal(builder.getStats().parsedSources, 4);
  assert.strictEqual(builder.update(structuredClone(vault)), first);
  assert.equal(builder.getStats().parsedSources, 0);
  vault[1].source += '\nAn explanatory sentence.';
  assert.strictEqual(builder.update(vault), first);
  assert.equal(builder.getStats().parsedSources, 1);
  vault[1].source = vault[1].source.replace('|alias', '|another label');
  assert.strictEqual(builder.update(vault), first);
  assert.equal(builder.getStats().parsedSources, 1);
  vault[1].source += '\n[[Second concept]]';
  assert.notStrictEqual(builder.update(vault), first);
  assert.ok(builder.update(vault).edges.some(edge => edge.source === 'a' && edge.target === 'c'));
});

test('cached links re-resolve when targets appear, rename, delete, or change first duplicate title', () => {
  const builder = createGraphBuilder(), vault = notes();
  builder.update(vault);
  vault.push({id:'new', title:'Unwritten', source:''});
  assert.ok(builder.update(vault).edges.some(edge => edge.source === 'c' && edge.target === 'new'));
  assert.equal(builder.getStats().parsedSources, 1);
  vault[4].title = 'Written';
  assert.ok(builder.update(vault).nodes.some(node => node.id === 'missing:Unwritten'));
  assert.equal(builder.getStats().parsedSources, 0);
  vault[4].title = 'Second concept';
  vault.splice(3, 1);
  assert.ok(builder.update(vault).edges.some(edge => edge.source === 'b' && edge.target === 'new'));
  assert.equal(builder.getStats().cachedSources, vault.length);
  builder.clear();
  assert.deepEqual(builder.getStats(), {updates:0, parsedSources:0, totalParsedSources:0, cachedSources:0});
  assert.deepEqual(builder.update([]), {nodes:[], edges:[]});
});

test('annotation provenance changes without reparsing and mandatory origin deduplicates explicit links', () => {
  const builder = createGraphBuilder(), vault = notes();
  vault[1].source += ' [[Source paper]]';
  let graph = builder.update(vault);
  assert.deepEqual(graph.edges.filter(edge => edge.source === 'a' && edge.target === 'pdf'), [{source:'a', target:'pdf', kind:'pdf-origin'}]);
  vault.push({id:'pdf2', title:'Other paper', source:'', kind:'pdf'});
  vault[1].pdfAnnotation.documentId = 'pdf2';
  graph = builder.update(vault);
  assert.ok(graph.edges.some(edge => edge.source === 'a' && edge.target === 'pdf2' && edge.kind === 'pdf-origin'));
  assert.ok(graph.edges.some(edge => edge.source === 'a' && edge.target === 'pdf' && !edge.kind));
  assert.equal(builder.getStats().parsedSources, 1);
  assert.deepEqual(graph, graphFromNotes(vault));
});

test('graph builder preserves Unicode normalization and ignores non-prose wiki syntax', () => {
  const builder = createGraphBuilder();
  const graph = builder.update([
    {id:'a', title:'A', source:String.raw`[[Café|alias]] $[[math]]$ \verb|[[code]]| % [[comment]]`},
    {id:'b', title:'CAFÉ', source:''},
  ]);
  assert.deepEqual(graph.edges, [{source:'a', target:'b'}]);
  assert.equal(graph.nodes.length, 2);
});

for (const size of [1000, 3000]) test(`Barnes–Hut layout stays subquadratic and finite for ${size} nodes`, () => {
  const points = Array.from({length:size}, (_, i) => ({x:Math.cos(i * 2.4) * 22 * Math.sqrt(i + 1), y:Math.sin(i * 2.4) * 22 * Math.sqrt(i + 1), vx:0, vy:0, pinned:i === 0}));
  const ids = points.map((_, i) => String(i));
  const links = points.slice(1).map((_, i) => [i, i + 1]);
  const fixed = {...points[0]}, dragged = {...points[1]};
  const metrics = GraphView.prototype._layoutStep.call({_dragNode:'1'}, points, links, ids, 1);
  assert.ok(metrics.interactions < size * size / 5, JSON.stringify(metrics));
  assert.deepEqual(points[0], fixed);
  assert.deepEqual(points[1], dragged);
  assert.ok(points.every(p => [p.x,p.y,p.vx,p.vy].every(Number.isFinite)));
});

test('coincident nodes terminate with bounded work instead of infinite subdivision', () => {
  const points = Array.from({length:1000}, () => ({x:0, y:0, vx:0, vy:0, pinned:false}));
  const metrics = GraphView.prototype._layoutStep.call({_dragNode:null}, points, [], points.map((_, i) => String(i)), 1);
  assert.ok(metrics.interactions < 5000);
  assert.ok(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
});
