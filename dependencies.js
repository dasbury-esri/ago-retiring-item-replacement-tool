import { pool, searchItems } from './arcgis.js';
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
    skipped: new Map(), scanned: 0, status: 'pending', error: '',
  };
  index.finished = new Promise((resolve) => { index.finish = () => resolve(); });
  return index;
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
export async function scanOrganization(index, { orgId, session, read, cached, stopped, progress }) {
  index.status = 'running';
  let batch = [];
  const flush = async () => {
    const items = batch;
    batch = [];
    await pool(items, 6, async (item) => {
      if (stopped()) return;
      let found;
      try {
        const previous = cached.get(item.id);
        found = previous && previous.modified != null && previous.modified === item.modified && !previous.reasons.length
          ? previous : await read(item);
      } catch (error) {
        found = { ids: referencedIds(item, []), reasons: [error.message] };
      }
      recordReferences(index, item, found);
      index.scanned += 1;
      progress();
    });
  };
  try {
    if (!orgId) throw new Error('The signed-in account has no organization ID.');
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

export const sharingLabel = (access) => ({
  public: 'Public', org: 'Organization', shared: 'Groups only', private: 'Private',
}[access] || 'Sharing unknown');

export function dependencyCoverage(index) {
  if (index.status === 'pending') return 'Organization-wide used-by lookup is waiting for the retirement scan.';
  if (index.status === 'running') return `Organization-wide used-by lookup: ${index.scanned.toLocaleString()} items read so far.`;
  if (index.status === 'skipped') return 'Organization-wide used-by lookup was not needed: no affected items found.';
  const incomplete = index.status !== 'complete' || index.unread.size > 0;
  return `Organization-wide used-by lookup ${incomplete ? 'incomplete' : 'complete for readable, supported items'}: ` +
    `${index.scanned.toLocaleString()} items read` +
    (index.unread.size ? `; ${index.unread.size} could not be fully read` : '') +
    (index.status === 'stopped' ? '; stopped before completion' : '') +
    (index.error ? `; ${index.error}` : '') + '.';
}
