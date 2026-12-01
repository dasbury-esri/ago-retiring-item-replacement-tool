import test from 'node:test';
import assert from 'node:assert/strict';
import { consumers, dependencyCoverage, dependencyIndex, recordReferences, referencedIds, scanOrganization } from '../dependencies.js';

const target = 'a'.repeat(32), story = 'b'.repeat(32), app = 'c'.repeat(32), map = 'd'.repeat(32);
const item = (id, type, access = 'private') => ({ id, title: `${type} ${id[0]}`, type, owner: `owner-${id[0]}`, access, modified: 123 });
const references = (ids, reasons = []) => ({ ids: new Set(ids), reasons });
const options = (overrides = {}) => ({
  orgId: 'test-org', session: null, cached: new Map(), stopped: () => false, progress: () => {},
  read: async () => references([]), ...overrides,
});

test('organization scope ignores retirement filters and finds other owners at every sharing level', async (t) => {
  const index = dependencyIndex();
  const parents = [
    item(story, 'StoryMap'), item(app, 'Dashboard', 'org'), item(map, 'Web Map', 'shared'),
    item('e'.repeat(32), 'Web Mapping Application', 'public'),
  ];
  const skipped = item('f'.repeat(32), 'PDF');
  const read = [];
  t.mock.method(globalThis, 'fetch', async (address) => {
    const q = new URL(address).searchParams.get('q');
    assert.match(q, /^\(orgid:test-org\) AND created:/);
    assert.doesNotMatch(q, /owner:|access:|type:|Canyon/);
    return Response.json({ total: 6, results: [item(target, 'Web Map'), ...parents, skipped], nextStart: -1 });
  });
  const cached = new Map([
    [target, { ...references([]), modified: 123 }],
    ['9'.repeat(32), { ...references([target]), modified: 123 }],
  ]);
  await scanOrganization(index, options({
    cached,
    read: async (parent) => {
      read.push(parent.id);
      return references(parent.id === story ? [map] : [target]);
    },
  }));
  assert.equal(index.status, 'complete');
  assert.equal(index.scanned, 5);
  assert.equal(index.skipped.get('PDF'), 1);
  assert.equal(read.includes(target), false, 'same-revision target read is reused');
  assert.equal(index.items.has('9'.repeat(32)), false, 'cached items outside the org inventory do not leak into used by');
  const found = consumers(index, target);
  assert.equal(found.length, 4);
  assert.deepEqual(new Set(found.map(({ item }) => item.access)), new Set(['private', 'org', 'shared', 'public']));
  assert.deepEqual(found.find(({ item }) => item.id === story).via.map((entry) => entry.id), [map]);
  assert.equal(found.find(({ item }) => item.id === story).item.owner, 'owner-b');
});

test('item URL, saved data and draft mentions are indexed without duplicates or self-references', () => {
  const parent = { ...item(story, 'StoryMap'), url: `https://example.com/?id=${target}` };
  const ids = referencedIds(parent, [
    { text: JSON.stringify({ itemId: map.toUpperCase(), self: story }) },
    { text: `draft contains ${target} and ${map}` },
  ]);
  assert.deepEqual(ids, new Set([target, map]));
});

test('indirect consumers beyond three hops, cycles, and changed references retain correct sharing', () => {
  const index = dependencyIndex();
  const chain = [story, app, map, 'e'.repeat(32), 'f'.repeat(32)];
  chain.forEach((id, i) => recordReferences(index, item(id, 'Web Mapping Application'), references([i ? chain[i - 1] : target])));
  recordReferences(index, item(target, 'Web Map'), references([chain.at(-1)]));
  assert.equal(consumers(index, target).length, 5);
  assert.equal(consumers(index, target).at(-1).via.length, 4);
  recordReferences(index, item(chain.at(-1), 'Web Mapping Application', 'public'), references([target]));
  const direct = consumers(index, target).find(({ item }) => item.id === chain.at(-1));
  assert.equal(direct.item.access, 'public');
  assert.deepEqual(direct.via, []);
  recordReferences(index, item(story, 'StoryMap'), references([]));
  assert.equal(consumers(index, target).some(({ item }) => item.id === story), false);
});

test('failed reads remain incomplete and stale or failed cached reads are retried', async (t) => {
  const index = dependencyIndex();
  const parent = { ...item(story, 'StoryMap'), url: `https://example.com/?id=${target}` };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    total: 2, results: [parent, item(app, 'Dashboard')], nextStart: -1,
  }));
  const reads = [];
  await scanOrganization(index, options({
    cached: new Map([
      [story, { ...references([]), modified: 122 }],
      [app, { ...references([], ['old failure']), modified: 123 }],
    ]),
    read: async (entry) => {
      reads.push(entry.id);
      if (entry.id === story) throw new Error('Forbidden');
      return references([target], ['One draft could not be read']);
    },
  }));
  assert.equal(reads.length, 2);
  assert.equal(index.unread.size, 2);
  assert.match(dependencyCoverage(index), /incomplete.*2 could not be fully read/);
  assert.equal(consumers(index, target).length, 2, 'readable evidence is retained even when other content is unreadable');
});

test('search failure preserves discovered parents and resolves pending consumer checks', async (t) => {
  const index = dependencyIndex();
  t.mock.method(globalThis, 'fetch', async (address) => {
    if (new URL(address).searchParams.get('start') === '1') {
      return Response.json({ total: 2, results: [item(story, 'StoryMap')], nextStart: 2 });
    }
    return Response.json({ error: { code: 403, message: 'Search permission denied' } });
  });
  await scanOrganization(index, options({ read: async () => references([target]) }));
  await index.finished;
  assert.equal(index.status, 'failed');
  assert.match(dependencyCoverage(index), /incomplete.*Search permission denied/);
  assert.equal(consumers(index, target).length, 1);
});

test('stopped organization lookup is not presented as an empty successful search', async (t) => {
  const index = dependencyIndex();
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    total: 1, results: [item(story, 'StoryMap')], nextStart: -1,
  }));
  await scanOrganization(index, options({ stopped: () => true }));
  await index.finished;
  assert.equal(index.scanned, 0);
  assert.equal(index.status, 'stopped');
  assert.match(dependencyCoverage(index), /incomplete.*stopped/);
});
