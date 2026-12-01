import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLookup, findReferences } from '../match.js';
import { reportReferences } from '../references.js';

const OLD = 'a'.repeat(32), OTHER = 'b'.repeat(32), NEW = 'c'.repeat(32);
const lookup = buildLookup(
  [OLD, OTHER].map((item_id) => ({ item_id, title: item_id, superceded_by: 'No replacement item' })),
  new Map(),
);
const story = () => ({
  nodes: { 'n-one': { type: 'embed', data: { title: 'One card', url: `https://example.com/${OLD}`, embedResourceId: 'r-one' } } },
  resources: { 'r-one': { type: 'portal-item', data: { itemId: OLD } } },
});
const locations = (documents) => documents.flatMap(([name, doc]) =>
  findReferences(doc, lookup).map((location) => ({ ...location, document: { name, doc } })));
const group = (documents, type = 'StoryMap') => reportReferences({ type }, locations(documents));

test('one node and its resource across data, draft and published content become one reference with six paths', () => {
  const raw = locations([['data', story()], ['draft_123.json', story()], ['published_data.json', story()]]);
  assert.equal(raw.length, 6);
  const references = reportReferences({ type: 'StoryMap' }, raw);
  assert.equal(references.length, 1);
  assert.equal(references[0].nodeId, 'n-one');
  assert.equal(references[0].title, 'One card');
  assert.equal(references[0].copies.length, 6);
  assert.deepEqual(new Set(references[0].copies.map((copy) => `${copy.document.name}/${copy.path.join('/')}`)),
    new Set(raw.map((copy) => `${copy.document.name}/${copy.path.join('/')}`)));
  assert.equal(raw.length, 6, 'presentation grouping does not discard matching evidence');
});

test('shared resources remain separate uses in separate nodes, including resource-only matches', () => {
  const doc = story();
  delete doc.nodes['n-one'].data.url;
  doc.nodes['n-two'] = { data: { title: 'Another card', embedResourceId: 'r-one' } };
  const references = group([['data', doc]]);
  assert.equal(references.length, 2);
  assert.deepEqual(references.map((reference) => reference.nodeId), ['n-one', 'n-two']);
  assert.ok(references.every((reference) => reference.copies.length === 1));
});

test('unlinked saved resources are not merged by a coincidental retiring ID, and draft-only leftovers stay flagged', () => {
  const doc = story();
  delete doc.nodes['n-one'].data.embedResourceId;
  const references = group([['data', doc]]);
  assert.equal(references.length, 2);
  assert.equal(references[0].nodeId, 'n-one');
  assert.equal(references[1].resourceId, 'r-one');
  const clean = story();
  clean.nodes['n-one'].data.url = `https://example.com/${NEW}`;
  clean.resources['r-one'].data.itemId = NEW;
  const remaining = group([['data', clean], ['published_data.json', clean], ['draft_123.json', story()]]);
  assert.equal(remaining.length, 1);
  assert.deepEqual(remaining[0].copies.map((copy) => copy.document.name), ['draft_123.json', 'draft_123.json']);
  assert.deepEqual(group([['data', clean], ['published_data.json', clean]]), []);
});

test('resource chains terminate on cycles and preserve the owning node', () => {
  const doc = story();
  delete doc.nodes['n-one'].data.url;
  doc.resources['r-one'] = { data: { nextResourceId: 'r-two' } };
  doc.resources['r-two'] = { data: { nextResourceId: 'r-one', itemId: OLD } };
  const references = group([['data', doc]]);
  assert.equal(references.length, 1);
  assert.equal(references[0].nodeId, 'n-one');
  assert.deepEqual(references[0].location.path, ['resources', 'r-two', 'data']);
});

test('different retiring items in the same node are separate references', () => {
  const doc = story();
  doc.nodes['n-one'].data.other = OTHER;
  const references = group([['data', doc]]);
  assert.equal(references.length, 2);
  assert.deepEqual(references.map(({ location }) => location.retiring.id), [OLD, OTHER]);
  assert.deepEqual(references.map(({ copies }) => copies.length), [2, 1]);
});

test('non-StoryMap locations and ambiguous service matches retain their original meaning', () => {
  const raw = locations([['data', story()]]);
  const references = reportReferences({ type: 'Web Map' }, raw);
  assert.equal(references.length, raw.length);
  assert.equal(references[0].location, raw[0]);
  const url = 'https://example.com/arcgis/rest/services/Shared/FeatureServer';
  const shared = buildLookup([OLD, OTHER].map((item_id) => ({ item_id })),
    new Map([[OLD, { url }], [OTHER, { url }]]));
  const doc = { nodes: { 'n-map': { data: { url } } } };
  const document = { name: 'data', doc };
  const grouped = reportReferences({ type: 'StoryMap' }, findReferences(doc, shared).map((location) => ({ ...location, document })));
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].location.retiring, null);
  assert.equal(grouped[0].location.candidates.length, 2);
});
