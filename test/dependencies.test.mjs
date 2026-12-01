import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cacheReferences, consumers, dependencyCache, dependencyCoverage, dependencyEstimate, dependencyIndex, dependencyResult,
  explainReadError, prepareDependencyCache, recordReferences, referencedIds, scanOrganization,
} from '../dependencies.js';
import { itemBytes } from '../arcgis.js';

const target = 'a'.repeat(32), story = 'b'.repeat(32), app = 'c'.repeat(32), map = 'd'.repeat(32);
const item = (id, type, access = 'private') => ({ id, title: `${type} ${id[0]}`, type, owner: `owner-${id[0]}`, access, modified: 123 });
const references = (ids, reasons = []) => ({ ids: new Set(ids), reasons });
const options = (overrides = {}) => ({
  orgId: 'test-org', session: null, cache: dependencyCache(), stopped: () => false, progress: () => {},
  read: async () => references([]), ...overrides,
});

function countResponse(items) {
  const counts = new Map();
  for (const entry of items) counts.set(entry.type.toLowerCase(), (counts.get(entry.type.toLowerCase()) || 0) + 1);
  return Response.json({ aggregations: { counts: [{ fieldValues: [...counts].map(([value, count]) => ({ value, count })) }] } });
}

test('organization scope ignores retirement filters and finds other owners at every sharing level', async (t) => {
  const index = dependencyIndex();
  const parents = [
    item(story, 'StoryMap'), item(app, 'Dashboard', 'org'), item(map, 'Web Map', 'shared'),
    item('e'.repeat(32), 'Web Mapping Application', 'public'),
  ];
  const skipped = item('f'.repeat(32), 'PDF');
  const read = [];
  t.mock.method(globalThis, 'fetch', async (address) => {
    const params = new URL(address).searchParams;
    const q = params.get('q');
    if (params.has('countFields')) {
      assert.equal(q, 'orgid:test-org');
      return countResponse([item(target, 'Web Map'), ...parents, skipped]);
    }
    assert.match(q, /^\(orgid:test-org\) AND created:/);
    assert.doesNotMatch(q, /owner:|access:|type:|Canyon/);
    return Response.json({ total: 6, results: [item(target, 'Web Map'), ...parents, skipped], nextStart: -1 });
  });
  const cache = dependencyCache();
  prepareDependencyCache(cache, 'test-org', undefined);
  cacheReferences(cache, item(target, 'Web Map'), references([]));
  cacheReferences(cache, item('9'.repeat(32), 'Web Map'), references([target]));
  await scanOrganization(index, options({
    cache,
    read: async (parent) => {
      read.push(parent.id);
      return references(parent.id === story ? [map] : [target]);
    },
  }));
  assert.equal(index.status, 'complete');
  assert.equal(index.scanned, 5);
  assert.equal(index.total, 5, 'unsupported types do not inflate the time estimate');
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

test('finished scans report individual read failures and retry stale or failed cached reads', async (t) => {
  const index = dependencyIndex();
  const parent = { ...item(story, 'StoryMap'), url: `https://example.com/?id=${target}` };
  t.mock.method(globalThis, 'fetch', async (address) => new URL(address).searchParams.has('countFields')
    ? countResponse([parent, item(app, 'Dashboard')])
    : Response.json({ total: 2, results: [parent, item(app, 'Dashboard')], nextStart: -1 }));
  const reads = [];
  const cache = dependencyCache();
  prepareDependencyCache(cache, 'test-org', undefined);
  cacheReferences(cache, { ...parent, modified: 122 }, references([]));
  cacheReferences(cache, item(app, 'Dashboard'), references([], ['old failure']));
  await scanOrganization(index, options({
    cache,
    read: async (entry) => {
      reads.push(entry.id);
      if (entry.id === story) throw new Error('Forbidden');
      return references([target], ['One draft could not be read']);
    },
  }));
  assert.equal(reads.length, 2);
  assert.equal(index.unread.size, 2);
  assert.equal(index.status, 'complete', 'the organization search finished despite individual read failures');
  assert.match(dependencyCoverage(index), /finished with unread content: 2 items checked; 2 could not be fully read/);
  assert.equal(dependencyResult(index, 0, { errors: [] }), 'No dependencies were found for this item.');
  assert.equal(consumers(index, target).length, 2, 'readable evidence is retained even when other content is unreadable');
});

test('search failure preserves discovered parents and resolves pending consumer checks', async (t) => {
  const index = dependencyIndex();
  t.mock.method(globalThis, 'fetch', async (address) => {
    if (new URL(address).searchParams.has('countFields')) return countResponse([item(story, 'StoryMap'), item(app, 'Dashboard')]);
    if (new URL(address).searchParams.get('start') === '1') {
      return Response.json({ total: 2, results: [item(story, 'StoryMap')], nextStart: 2 });
    }
    return Response.json({ error: { code: 403, message: 'Search permission denied' } });
  });
  await scanOrganization(index, options({ read: async () => references([target]) }));
  await index.finished;
  assert.equal(index.status, 'failed');
  assert.match(dependencyCoverage(index), /incomplete.*Search permission denied/);
  assert.equal(dependencyResult(index, 0, null), 'The dependency scan failed before completion.');
  assert.equal(consumers(index, target).length, 1);
});

test('stopped organization lookup is not presented as an empty successful search', async (t) => {
  const index = dependencyIndex();
  t.mock.method(globalThis, 'fetch', async (address) => new URL(address).searchParams.has('countFields')
    ? countResponse([item(story, 'StoryMap')])
    : Response.json({ total: 1, results: [item(story, 'StoryMap')], nextStart: -1 }));
  await scanOrganization(index, options({ stopped: () => true }));
  await index.finished;
  assert.equal(index.scanned, 0);
  assert.equal(index.status, 'stopped');
  assert.match(dependencyCoverage(index), /incomplete.*stopped/);
  assert.equal(dependencyResult(index, 0, null), 'The dependency scan was stopped before completion.');
});

test('tab cache reuses unchanged content, refreshes metadata, retries failures, and detects edits and deletions', async (t) => {
  const cache = dependencyCache();
  let items = [item(story, 'StoryMap'), item(app, 'Dashboard'), item(map, 'Web Map')];
  let fail = true;
  const reads = [];
  let inventories = 0;
  t.mock.method(globalThis, 'fetch', async (address) => {
    if (new URL(address).searchParams.has('countFields')) return countResponse(items);
    inventories += 1;
    return Response.json({ total: items.length, results: items, nextStart: -1 });
  });
  const run = async (force = false) => {
    const index = dependencyIndex();
    await scanOrganization(index, options({
      cache, force,
      read: async (entry) => {
        reads.push(entry.id);
        if (entry.id === app && fail) return references([target], ['HTTP 500']);
        return references([target]);
      },
    }));
    return index;
  };
  await run();
  assert.equal(cache.entries.has(app), false, 'failed reads must not become reusable results');
  const extra = item('9'.repeat(32), 'Web Mapping Application');
  items = [{ ...items[0], owner: 'new-owner', access: 'public' }, items[1], extra];
  fail = false;
  reads.length = 0;
  const second = await run();
  assert.deepEqual(new Set(reads), new Set([app, extra.id]));
  assert.equal(second.reused, 1);
  assert.equal(cache.entries.has(map), false, 'deleted or newly inaccessible items are evicted');
  const parent = consumers(second, target).find(({ item }) => item.id === story).item;
  assert.equal(parent.owner, 'new-owner');
  assert.equal(parent.access, 'public', 'sharing comes from the current inventory, not the content cache');
  items = [{ ...items[0], modified: 124 }, items[1], { ...extra, url: 'https://example.com/changed' }];
  reads.length = 0;
  await run();
  assert.deepEqual(new Set(reads), new Set([story, extra.id]));
  reads.length = 0;
  const forced = await run(true);
  assert.equal(forced.reused, 0);
  assert.equal(reads.length, 3);
  assert.equal(inventories, 4, 'every pass refreshes the organization inventory');
});

test('cache is isolated by organization and signed-in account', async (t) => {
  const cache = dependencyCache();
  const items = [item(story, 'StoryMap')];
  t.mock.method(globalThis, 'fetch', async (address) => new URL(address).searchParams.has('countFields')
    ? countResponse(items) : Response.json({ total: 1, results: items, nextStart: -1 }));
  let reads = 0;
  for (const [orgId, username] of [['one', 'alice'], ['one', 'bob'], ['two', 'bob']]) {
    const index = dependencyIndex();
    await scanOrganization(index, options({
      orgId, cache, session: { username, token: 'test-token', expires: Date.now() + 1800000 },
      read: async () => { reads += 1; return references([target]); },
    }));
    assert.equal(index.reused, 0);
  }
  assert.equal(reads, 3);
});

test('missing revision timestamps cannot produce stale cache hits', async (t) => {
  const cache = dependencyCache();
  const parent = { ...item(story, 'StoryMap'), modified: undefined };
  t.mock.method(globalThis, 'fetch', async (address) => new URL(address).searchParams.has('countFields')
    ? countResponse([parent]) : Response.json({ total: 1, results: [parent], nextStart: -1 }));
  let reads = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    await scanOrganization(dependencyIndex(), options({
      cache, read: async () => { reads += 1; return references([target]); },
    }));
  }
  assert.equal(reads, 2);
  assert.equal(cache.entries.size, 0);
});

test('ETA uses measured throughput with seconds, minutes, warmup and finishing states', (t) => {
  let now = 500;
  t.mock.method(Date, 'now', () => now);
  const index = { ...dependencyIndex(), status: 'running', total: 10, scanned: 5, began: 0 };
  assert.equal(dependencyEstimate(index), 'calculating…');
  now = 10000;
  assert.equal(dependencyEstimate(index), '10 seconds');
  assert.match(dependencyCoverage(index), /5 items read so far\. Estimated time to completion 10 seconds\./);
  now = 60000;
  assert.equal(dependencyEstimate(index), '1 minute');
  now = 120000;
  assert.equal(dependencyEstimate(index), '2 minutes');
  index.scanned = 10;
  assert.equal(dependencyEstimate(index), 'finishing…');
});

test('a failed time-estimate count does not stop scanning or silently pretend an estimate exists', async (t) => {
  const index = dependencyIndex();
  t.mock.method(globalThis, 'fetch', async (address) => new URL(address).searchParams.has('countFields')
    ? Response.json({ error: { code: 503, message: 'Count unavailable (HTTP 503)' } })
    : Response.json({ total: 1, results: [item(story, 'StoryMap')], nextStart: -1 }));
  await scanOrganization(index, options({ read: async () => references([target]) }));
  assert.equal(consumers(index, target).length, 1);
  assert.equal(index.status, 'complete');
  assert.match(index.estimateError, /HTTP 503/);
  assert.match(dependencyEstimate(index), /unavailable/);
});

test('empty dependency results distinguish pending checks, incomplete coverage and a completed search', () => {
  const index = dependencyIndex();
  const recorded = { items: [], errors: [] };
  for (const status of ['pending', 'running']) {
    index.status = status;
    assert.equal(dependencyResult(index, 0, recorded), 'The dependency scan is currently running. No results for this item yet.');
  }
  index.status = 'complete';
  assert.match(dependencyResult(index, 0, null), /Checking ArcGIS/);
  assert.equal(dependencyResult(index, 0, recorded), 'No content in the organization was found that references this item.');
  index.unread.set(story, {});
  assert.equal(dependencyResult(index, 0, recorded), 'No dependencies were found for this item.');
  index.unread.clear();
  assert.equal(dependencyResult(index, 0, { errors: ['Denied'] }), 'No dependencies were found for this item.');
  assert.equal(dependencyResult(index, 1, recorded), '1 item found that depends upon this item:');
  assert.equal(dependencyResult(index, 2, recorded), '2 items found that depend upon this item:');
});

test('HTTP read failures retain the original error and gain a brief explanation', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }));
  await assert.rejects(itemBytes(story), (error) => {
    const explanation = explainReadError(error.message);
    assert.ok(explanation.startsWith(error.message));
    assert.match(explanation, /HTTP 500:.*server.*internal error/);
    return true;
  });
  assert.equal(explainReadError('Unsupported archive'), 'Unsupported archive');
});
