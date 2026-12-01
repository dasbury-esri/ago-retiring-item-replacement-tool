function resourceOwners(document) {
  const resources = document.doc?.resources || {}, owners = new Map();
  const linked = (value, found = new Set()) => {
    if (typeof value === 'string' && Object.hasOwn(resources, value)) found.add(value);
    else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) linked(child, found);
    }
    return found;
  };
  for (const [id, node] of Object.entries(document.doc?.nodes || {})) {
    const visited = new Set(), queue = [...linked(node)];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const resource = queue[cursor];
      if (visited.has(resource)) continue;
      visited.add(resource);
      if (!owners.has(resource)) owners.set(resource, new Set());
      owners.get(resource).add(id);
      queue.push(...linked(resources[resource]));
    }
  }
  return owners;
}

/** Presentation groups only: every scanned storage location remains available. */
export function reportReferences(item, locations) {
  if (item.type !== 'StoryMap') return locations.map((location) => ({ location, copies: [location] }));
  const groups = new Map(), owners = new Map();
  for (const original of locations) {
    const { document, path } = original;
    const kind = path[0], id = path[1];
    if (!['nodes', 'resources'].includes(kind) || !id || !Object.hasOwn(document.doc?.[kind] || {}, id)) {
      groups.set(original, { location: original, copies: [original] });
      continue;
    }
    if (!owners.has(document)) owners.set(document, resourceOwners(document));
    const nodes = kind === 'nodes' ? [id] : [...(owners.get(document).get(id) || [])];
    const targets = nodes.length ? nodes.map((nodeId) => ({ nodeId })) : [{ resourceId: id }];
    // Separate explicit item IDs, but never turn an ambiguous service URL into a resolved item.
    const parts = original.hits.some((hit) => hit.kind === 'id')
      ? original.candidates.map((entry) => ({ ...original, candidates: [entry], retiring: entry }))
      : [original];
    for (const location of parts) {
      for (const target of targets) {
        const key = JSON.stringify([target.nodeId ? 'node' : 'resource', target.nodeId || target.resourceId,
          location.candidates.map((entry) => entry.id).sort()]);
        if (!groups.has(key)) {
          const node = document.doc.nodes?.[target.nodeId];
          groups.set(key, { ...target, location, copies: [],
            title: node?.data?.title || node?.data?.caption || '' });
        }
        const group = groups.get(key);
        group.copies.push(location);
        if (kind === 'nodes' && group.location.path[0] !== 'nodes') group.location = location;
      }
    }
  }
  return [...groups.values()];
}
