import test from 'node:test';
import assert from 'node:assert/strict';
import { dependencyIndex, recordReferences } from '../dependencies.js';
import { reportEntries, reportMetrics } from '../report.js';

const scope = { owner: '', access: '' };
const filters = { type: '', owner: '', access: '', sort: 'scan' };
function result(id, metadata = {}) {
  const dependencies = dependencyIndex();
  dependencies.status = 'complete';
  return { item: { id, title: id, type: 'Web Map', owner: 'alice', access: 'public', ...metadata },
    dependencies, recorded: { items: [], errors: [] } };
}
const ids = (results, selection = {}, scanScope = scope) =>
  reportEntries(results, { ...filters, ...selection }, scanScope).map(({ result }) => result.item.id);

test('report filters combine and honor the original owner and sharing scan scope', () => {
  const results = [
    result('map'), result('story', { type: 'StoryMap' }),
    result('private-map', { access: 'private' }), result('other-owner', { owner: 'bob' }),
  ];
  assert.deepEqual(ids(results, { type: 'Web Map', owner: 'alice', access: 'public' }), ['map']);
  assert.deepEqual(ids(results, { type: 'StoryMap', owner: 'bob' }), []);
  assert.deepEqual(ids(results, { owner: 'bob', access: 'private' }, { owner: 'alice', access: 'public' }),
    results.map(({ item }) => item.id), 'unavailable report filters cannot hide results');
  assert.deepEqual(ids(results), results.map(({ item }) => item.id));
});

test('view sorting is numeric and stable, and unknown counts come last in either direction', () => {
  const results = [
    result('unknown'), result('ten', { numViews: 10 }), result('two', { numViews: 2 }),
    result('zero', { numViews: 0 }), result('also-ten', { numViews: 10 }),
  ];
  assert.deepEqual(ids(results, { sort: 'views-desc' }), ['ten', 'also-ten', 'two', 'zero', 'unknown']);
  assert.deepEqual(ids(results, { sort: 'views-asc' }), ['zero', 'two', 'ten', 'also-ten', 'unknown']);
  assert.deepEqual(ids(results), ['unknown', 'ten', 'two', 'zero', 'also-ten'], 'sorting does not mutate scan order');
  for (const numViews of [undefined, null, '100', -1, NaN]) {
    assert.equal(reportMetrics(result('invalid', { numViews })).views, null);
  }
});

test('used-by sorting deduplicates direct, indirect and recorded consumers, including cycles', () => {
  const first = result('target'), second = result('other');
  const add = (id, refs) => recordReferences(first.dependencies, { id }, { ids: new Set(refs), reasons: [] });
  add('direct', ['target']);
  add('indirect', ['direct', 'target']);
  add('farther', ['indirect']);
  add('target', ['farther']);
  first.recorded.items = [{ id: 'direct' }, { id: 'recorded-only' }, { id: 'recorded-only' }, { id: 'target' }];
  assert.equal(reportMetrics(first).usedBy, 4);
  assert.deepEqual(ids([second, first], { sort: 'used-desc' }), ['target', 'other']);
  assert.deepEqual(ids([first, second], { sort: 'used-asc' }), ['other', 'target']);
});

test('pending counts are unknown and partial checks remain distinguishable from a completed zero', () => {
  const pending = result('pending'), complete = result('complete');
  pending.dependencies.status = 'running';
  assert.equal(reportMetrics(pending).usedBy, null);
  assert.equal(reportMetrics(complete).usedBy, 0);
  assert.equal(reportMetrics(complete).partial, false);
  for (const sort of ['used-desc', 'used-asc']) assert.deepEqual(ids([pending, complete], { sort }), ['complete', 'pending']);
  complete.recorded.errors.push('ArcGIS dependency API unavailable');
  assert.equal(reportMetrics(complete).partial, true);
  complete.recorded = null;
  assert.equal(reportMetrics(complete).partial, true);
  complete.dependencies.status = 'stopped';
  assert.equal(reportMetrics(complete).partial, true);
});
