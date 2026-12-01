import { combinedConsumers } from './dependencies.js';

export function reportMetrics(result) {
  const { item, dependencies, recorded } = result;
  const pending = ['pending', 'running'].includes(dependencies.status);
  return {
    views: Number.isInteger(item.numViews) && item.numViews >= 0 ? item.numViews : null,
    usedBy: pending ? null : combinedConsumers(dependencies, item.id, recorded?.items).length,
    partial: dependencies.status !== 'complete' || dependencies.unread.size > 0 || !recorded || recorded.errors.length > 0,
  };
}

/** Scope is captured at scan start, not read from the editable scan form. */
export function reportEntries(results, filters, scope) {
  const entries = results.filter(({ item }) =>
    (!filters.type || item.type === filters.type) &&
    (scope.owner || !filters.owner || item.owner === filters.owner) &&
    (scope.access || !filters.access || item.access === filters.access))
    .map((result) => ({ result, ...reportMetrics(result) }));
  if (filters.sort === 'scan') return entries;
  const ascending = filters.sort.endsWith('-asc');
  const metric = filters.sort.startsWith('views-') ? 'views' : 'usedBy';
  return entries.sort((a, b) => {
    if (filters.sort === 'title') return (a.result.item.title || a.result.item.id).localeCompare(b.result.item.title || b.result.item.id);
    if (a[metric] === null) return b[metric] === null ? 0 : 1;
    if (b[metric] === null) return -1;
    return ascending ? a[metric] - b[metric] : b[metric] - a[metric];
  });
}
