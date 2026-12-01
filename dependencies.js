import { pool, searchItems, typeCounts } from './arcgis.js';
import { isScanned } from './types.js';

export function referencedIds(item, documents) {
  const ids = new Set([item.url || '', ...documents.map((document) => document.text)]
    .flatMap((text) => text.toLowerCase().match(/\b[0-9a-f]{32}\b/g) || []));
  ids.delete(item.id);
  return ids;
}

export function dependencyIndex() {
  const index = {
    items: new Map(), references: new Map(), mentions: new Map(), unread: new Map(),
    skipped: new Map(), scanned: 0, reused: 0, total: null, began: null, estimateError: '',
    status: 'pending', error: '',
  };
  index.finished = new Promise((resolve) => { index.finish = () => resolve(); });
  return index;
}

export const dependencyCache = () => ({ scope: null, entries: new Map() });

export function prepareDependencyCache(cache, orgId, username) {
  const scope = JSON.stringify([orgId, username]);
  if (cache.scope !== scope) {
    cache.entries.clear();
    cache.scope = scope;
  }
}

export function cacheReferences(cache, item, found) {
  if (found.reasons.length || !Number.isFinite(item.modified)) {
    cache.entries.delete(item.id);
    return;
  }
  cache.entries.set(item.id, {
    ids: found.ids, reasons: [], modified: item.modified, type: item.type, url: item.url || '',
  });
}

export function recordReferences(index, item, { ids, reasons }) {
  for (const id of index.references.get(item.id) || []) {
    const parents = index.mentions.get(id);
    parents.delete(item.id);
    if (!parents.size) index.mentions.delete(id);
  }
  index.items.set(item.id, item);
  index.references.set(item.id, ids);
  if (reasons.length) index.unread.set(item.id, { item, reasons });
  else index.unread.delete(item.id);
  for (const id of ids) {
    if (!index.mentions.has(id)) index.mentions.set(id, new Map());
    index.mentions.get(id).set(item.id, item);
  }
}

/** Search scope deliberately takes no retirement-scan filters. */
export async function scanOrganization(index, { orgId, session, read, cache, stopped, progress, force = false }) {
  index.status = 'running';
  prepareDependencyCache(cache, orgId, session?.username);
  if (force) cache.entries.clear();
  progress();
  let batch = [];
  const flush = async () => {
    const items = batch;
    batch = [];
    await pool(items, 6, async (item) => {
      if (stopped()) return;
      let found;
      try {
        const previous = cache.entries.get(item.id);
        if (previous && previous.modified === item.modified && previous.type === item.type && previous.url === (item.url || '')) {
          found = previous;
          index.reused += 1;
        } else {
          found = await read(item);
        }
      } catch (error) {
        found = { ids: referencedIds(item, []), reasons: [error.message] };
      }
      cacheReferences(cache, item, found);
      recordReferences(index, item, found);
      index.scanned += 1;
      progress();
    });
  };
  try {
    if (!orgId) throw new Error('The signed-in account has no organization ID.');
    try {
      const counts = await typeCounts(`orgid:${orgId}`, session);
      index.total = [...counts].filter(([type]) => isScanned(type)).reduce((sum, [, number]) => sum + number, 0);
    } catch (error) {
      index.estimateError = error.message;
    }
    index.began = Date.now();
    progress();
    for await (const item of searchItems(`orgid:${orgId}`, session)) {
      if (stopped()) break;
      if (index.items.has(item.id)) continue;
      index.items.set(item.id, item);
      if (!isScanned(item.type)) {
        index.skipped.set(item.type, (index.skipped.get(item.type) || 0) + 1);
        continue;
      }
      batch.push(item);
      if (batch.length >= 60) await flush();
    }
    await flush();
    index.status = stopped() ? 'stopped' : 'complete';
    if (index.status === 'complete') {
      for (const id of cache.entries.keys()) {
        if (!index.references.has(id)) cache.entries.delete(id);
      }
    }
  } catch (error) {
    await flush();
    index.error = error.message;
    index.status = 'failed';
  } finally {
    index.finish();
    progress();
  }
}

/** Breadth-first traversal keeps the shortest path and terminates on cycles. */
export function consumers(index, id) {
  const found = new Map();
  const queue = [{ id, via: [] }];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const from = queue[cursor];
    for (const item of index.mentions.get(from.id)?.values() || []) {
      if (item.id === id || found.has(item.id)) continue;
      found.set(item.id, { item, via: from.via });
      queue.push({ id: item.id, via: [item, ...from.via] });
    }
  }
  return [...found.values()];
}

export function combinedConsumers(index, id, recorded = []) {
  const found = new Map(consumers(index, id).map((entry) => [entry.item.id, entry]));
  for (const item of recorded) {
    if (item.id !== id && !found.has(item.id)) found.set(item.id, { item, via: [], recorded: true });
  }
  return [...found.values()];
}

export const sharingLabel = (access) => ({
  public: 'Public', org: 'Organization', shared: 'Groups only', private: 'Private',
}[access] || 'Sharing unknown');

export function dependencyEstimate(index) {
  if (index.estimateError) return 'unavailable (item count could not be retrieved)';
  const elapsed = Date.now() - index.began;
  if (!index.total || index.began === null || index.scanned < 5 || elapsed < 1000) return 'calculating…';
  if (index.scanned >= index.total) return 'finishing…';
  const seconds = Math.ceil(elapsed / index.scanned * (index.total - index.scanned) / 1000);
  const number = seconds < 60 ? Math.max(1, seconds) : Math.ceil(seconds / 60);
  const unit = seconds < 60 ? 'second' : 'minute';
  return `${number} ${unit}${number === 1 ? '' : 's'}`;
}

export function dependencyCoverage(index) {
  if (index.status === 'pending') return 'Dependency scan is waiting for the retirement scan.';
  if (index.status === 'running') return 'Scanning item dependencies across your ArcGIS Online Organization: ' +
    `${index.scanned.toLocaleString()} items read so far. Estimated time to completion ${dependencyEstimate(index)}.`;
  if (index.status === 'skipped') return 'Dependency scan was not needed: no affected items found.';
  const outcome = index.status !== 'complete' ? 'incomplete'
    : index.unread.size ? 'finished with unread content' : 'complete';
  return `Dependency scan ${outcome}: ` +
    `${index.scanned.toLocaleString()} ${index.scanned === 1 ? 'item' : 'items'} checked` +
    (index.reused ? `; ${index.reused.toLocaleString()} reused from cache` : '') +
    (index.unread.size ? `; ${index.unread.size} could not be fully read` : '') +
    (index.status === 'stopped' ? '; stopped before completion' : '') +
    (index.error ? `; ${index.error}` : '') + '.';
}

export function dependencyResult(index, total, recorded) {
  if (total) return `${total} ${total === 1 ? 'item found that depends' : 'items found that depend'} upon this item:`;
  if (index.status === 'pending' || index.status === 'running') return 'The dependency scan is currently running. No results for this item yet.';
  if (index.status === 'stopped') return 'The dependency scan was stopped before completion.';
  if (index.status === 'failed') return 'The dependency scan failed before completion.';
  if (!recorded) return 'Checking ArcGIS-recorded dependencies for this item…';
  if (index.unread.size || recorded.errors.length) {
    return 'No dependencies were found for this item.';
  }
  return 'No content in the organization was found that references this item.';
}

export function explainReadError(reason) {
  const explanations = {
    400: 'the server rejected the request as invalid',
    401: 'sign-in is required or was not accepted',
    403: 'the server refused access; your account may not have permission',
    404: 'the requested item or resource was not found or is not accessible',
    408: 'the server timed out waiting for the request',
    429: 'too many requests; wait before retrying',
    500: 'the server encountered an internal error; retry later',
    502: 'a gateway received an invalid response from another server',
    503: 'the service is temporarily unavailable; retry later',
    504: 'a gateway timed out waiting for another server',
  };
  const codes = [...new Set([...reason.matchAll(/\bHTTP\s+(\d{3})\b/gi)].map((match) => match[1]))];
  const details = codes.filter((code) => explanations[code]).map((code) => `HTTP ${code}: ${explanations[code]}`);
  return reason + (details.length ? ` — ${details.join('; ')}` : '');
}
