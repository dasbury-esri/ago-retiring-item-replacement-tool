// Pure matching and swap logic: no network, no DOM. Tested by test/match.test.mjs.

const SERVICE_KINDS = 'MapServer|FeatureServer|ImageServer|VectorTileServer|SceneServer';
const SERVICE_RE = new RegExp(
  `https?://([^/\\s"'<>]+)(/[^\\s"'<>?#]*?/(${SERVICE_KINDS}))(?:/(\\d+))?`, 'gi');
const ID_RE = /\b[0-9a-f]{32}\b/g;

/** Item types whose layer references this tool can rewrite. Everything else is report-only. */
export const FIXABLE_TYPES = new Set(['Web Map', 'Web Scene', 'Group Layer']);

/** Split a service URL into a host+path key (case-insensitive, protocol-insensitive) and layer index. */
export function serviceParts(url) {
  SERVICE_RE.lastIndex = 0;
  const m = SERVICE_RE.exec(String(url || ''));
  if (!m) return null;
  return {
    key: (m[1] + m[2]).toLowerCase(),
    root: m[0].slice(0, m[0].length - (m[4] === undefined ? 0 : m[4].length + 1)),
    kind: m[3].toLowerCase(),
    layer: m[4] === undefined ? null : Number(m[4]),
    matched: m[0],
  };
}

/** The table's "Replacement Item" column is an ID, several IDs, or prose such as "No replacement item". */
export function parseReplacement(value) {
  const text = String(value || '').trim();
  const ids = text.toLowerCase().match(ID_RE) || [];
  return { ids, note: ids.length ? '' : text || 'No replacement listed' };
}

/**
 * Esri's retirement notice in an item description links "a new version of this item".
 * Returns that item's ID when the description holds exactly one such link. Some notices link
 * "a similar item" instead, meaning there is no one-to-one replacement; pass that as label.
 */
export function newVersionLink(description, ownId, label = /new\s+version/i) {
  const anchors = /<a\b[^>]*href=['"][^'"]*?\b([0-9a-f]{32})\b[^'"]*['"][^>]*>([\s\S]*?)<\/a>/gi;
  const ids = new Set();
  for (const [, id, text] of String(description || '').matchAll(anchors)) {
    if (label.test(text.replace(/<[^>]+>/g, '')) && id.toLowerCase() !== ownId) ids.add(id.toLowerCase());
  }
  return ids.size === 1 ? [...ids][0] : null;
}

/** The date in Esri's retirement notice ("will retire in December 2028"), or null. */
export function retirementDate(description) {
  const text = String(description || '').replace(/<[^>]+>/g, ' ');
  const match = /will\s+(?:be\s+)?retired?\s+in\s+((?:[A-Z][a-z]+\s+)?\d{4})/.exec(text);
  return match ? match[1].replace(/\s+/g, ' ') : null;
}

/**
 * A replacement can itself be deprecated and link to a newer version. Returns the direct
 * replacement first, then each newer version in turn; the last entry is the most current.
 */
export function replacementChain(entry, lookup) {
  const chain = [];
  const seen = new Set([entry.id]);
  let id = entry.replacementIds.length === 1 ? entry.replacementIds[0] : null;
  while (id && !seen.has(id) && lookup.items.has(id) && chain.length < 6) {
    seen.add(id);
    chain.push(lookup.items.get(id));
    id = chain.at(-1).newVersionId;
  }
  return chain;
}

/**
 * The replacement is the "new version" link in the retiring item's description when there is
 * one, otherwise the table's. The table wins only when the description's item cannot be read
 * and the table's can.
 * Where neither gives one, a suggestion from this tool's own list is used and labelled.
 * @param rows   attributes from Esri's retirement table
 * @param items  Map of item id -> item metadata (retiring items and their replacements)
 */
export function buildLookup(rows, items, suggestions = {}) {
  const byId = new Map();
  const byUrl = new Map();
  for (const row of rows) {
    const meta = items.get(row.item_id) || {};
    const replacement = parseReplacement(row.superceded_by);
    if (replacement.ids.includes(row.item_id)) {   // seen in Esri's table: an item listed as its own replacement
      replacement.ids = [];
      replacement.note = "Esri's table lists this item as its own replacement, so there is nothing different to swap to";
    }
    const linked = meta.newVersionId || null;
    const tableIds = replacement.ids;
    const fromDescription = Boolean(linked) && (items.has(linked) || !tableIds.some((id) => items.has(id)));
    const other = fromDescription ? tableIds.filter((id) => id !== linked) : [linked].filter(Boolean);
    if (fromDescription) replacement.ids = [linked];
    const suggestion = replacement.ids.length ? null : suggestions[row.item_id];
    if (suggestion) replacement.ids = [suggestion.id];
    const entry = {
      id: row.item_id, title: row.title, type: row.item_type, owner: row.owner,
      description: meta.description || '',
      url: meta.url || null, replacementIds: replacement.ids, replacementNote: replacement.note,
      tableText: String(row.superceded_by || '').trim(),
      // 'Esri replacement table' also covers the usual case where table and description agree
      replacementSource: suggestion ? 'suggestion' : fromDescription && (other.length || !tableIds.length) ? 'description' : 'Esri replacement table',
      suggestionNote: suggestion ? suggestion.note : '',
      alternateId: other[0] || null,   // what the source that was not used says, when it differs
    };
    byId.set(entry.id, entry);
  }
  // A service that a replacement item also points at is not going away; only the retiring item
  // is. Layers on such a service are affected only if they name the retiring item by ID.
  const surviving = new Set();
  for (const entry of byId.values()) {
    for (const id of entry.replacementIds) {
      const parts = byId.has(id) ? null : serviceParts(items.get(id)?.url);
      if (parts) surviving.add(parts.key);
    }
  }
  for (const entry of byId.values()) {
    const parts = serviceParts(entry.url);
    if (!parts || surviving.has(parts.key)) continue;
    if (!byUrl.has(parts.key)) byUrl.set(parts.key, []);
    byUrl.get(parts.key).push(entry);
  }
  return { byId, byUrl, items };
}

function scanString(value, lookup) {
  const hits = [];
  for (const id of new Set(value.toLowerCase().match(ID_RE) || [])) {
    if (lookup.byId.has(id)) hits.push({ kind: 'id', value: id, retiring: [lookup.byId.get(id)] });
  }
  SERVICE_RE.lastIndex = 0;
  for (let m; (m = SERVICE_RE.exec(value));) {
    const candidates = lookup.byUrl.get((m[1] + m[2]).toLowerCase());
    if (candidates) hits.push({ kind: 'url', value: m[0], retiring: candidates });
  }
  return hits;
}

/**
 * Walk a JSON document (or plain text) and return one location per object that mentions a
 * retiring item. A location is resolved when the evidence points at exactly one retiring item:
 * an item ID wins over a URL, because many retiring items share one service URL.
 */
export function findReferences(doc, lookup) {
  const byPath = new Map();
  const add = (path, key, hits) => {
    if (!hits.length) return;
    const id = JSON.stringify(path);
    if (!byPath.has(id)) byPath.set(id, { path, hits: [] });
    for (const hit of hits) byPath.get(id).hits.push({ key, ...hit });
  };
  const walk = (node, path) => {
    for (const [key, child] of Object.entries(node)) {
      if (typeof child === 'string') add(path, key, scanString(child, lookup));
      else if (child && typeof child === 'object') walk(child, [...path, key]);
    }
  };
  if (typeof doc === 'string') add([], '(text)', scanString(doc, lookup));
  else if (doc && typeof doc === 'object') walk(doc, []);

  return [...byPath.values()].map((location) => {
    const idHits = location.hits.filter((hit) => hit.kind === 'id');
    const pool = (idHits.length ? idHits : location.hits).flatMap((hit) => hit.retiring);
    const candidates = [...new Map(pool.map((entry) => [entry.id, entry])).values()];
    return { ...location, candidates, retiring: candidates.length === 1 ? candidates[0] : null };
  });
}

export function pointer(path) {
  return path.length ? '/' + path.join('/') : '(top level)';
}

export function nodeAt(doc, path) {
  return path.reduce((node, key) => (node == null ? node : node[key]), doc);
}

/**
 * Decide whether a location can be fixed by swapping item ID and service URL.
 * Returns { fixable: false, reason } or { fixable: true, replacement, oldUrl, newUrl, changes }.
 * target picks a later item from replacementChain(), or one of several listed replacements;
 * the default is the direct replacement.
 * chosen means the user named target themselves, so what the table lists is not consulted.
 * Schema compatibility is checked separately, against the live services.
 */
export function planSwap(location, node, lookup, target, chosen = false) {
  const no = (reason) => ({ fixable: false, reason });
  let replacement = target;
  if (chosen) {
    if (lookup.byId.has(replacement.id)) return no('That item is itself on the retirement list.');
  } else {
    const targets = new Set(location.candidates.map((entry) => entry.replacementIds.join(',')));
    if (targets.size !== 1) return no('Several retiring items share this service URL and they have different replacements.');
    const sample = location.candidates[0];
    if (sample.replacementIds.length === 0) {
      return no(`Esri's table lists no replacement ArcGIS item for ${location.candidates.length > 1 ? 'these items' : 'this item'}: "${sample.replacementNote}".`);
    }
    if (sample.replacementIds.length > 1) {
      // One retiring item split into several: the user picks which of the listed items this layer becomes.
      if (!target || !sample.replacementIds.includes(target.id)) return no(`Esri lists ${sample.replacementIds.length} replacements for this item; choose one.`);
    } else {
      replacement = target || lookup.items.get(sample.replacementIds[0]);
    }
  }
  if (!replacement) return no('The replacement item could not be read.');
  if (!node || typeof node.url !== 'string') return no('No service URL at this location to swap.');
  const oldParts = serviceParts(node.url);
  const bare = node.url.split(/[?#]/)[0].replace(/\/+$/, '');
  if (!oldParts || oldParts.matched !== bare) return no('The URL here is not a plain service URL.');
  if (!location.candidates.some((entry) => (serviceParts(entry.url) || {}).key === oldParts.key)) {
    return no('The URL here is not the retiring item\'s service.');
  }
  const newParts = serviceParts(replacement.url);
  if (!newParts) return no('The replacement item has no service URL.');
  if (newParts.kind !== oldParts.kind) {
    return no(`Service type changes (${oldParts.kind} to ${newParts.kind}); the layer must be re-added by hand.`);
  }
  // A replacement item can point at the very same service; then only the item ID changes.
  const sameService = newParts.key === oldParts.key;
  const newUrl = sameService ? bare : newParts.root + (oldParts.layer === null ? '' : '/' + oldParts.layer);
  const changes = sameService ? [] : [{ key: 'url', from: node.url, to: newUrl }];
  if (typeof node.itemId === 'string' && node.itemId !== replacement.id) {
    changes.push({ key: 'itemId', from: node.itemId, to: replacement.id });
  }
  if (!changes.length) return no('This layer already points at the replacement; nothing to change.');
  return { fixable: true, replacement, oldUrl: bare, newUrl, changes, sameService };
}

const plain = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Which layer of the replacement service stands in for the retiring layer: the one with the
 * same number and name, else the only one with the same name, else the only layer there is.
 * Returns its id, or null when that cannot be told and the user has to choose.
 * @param old     { id, name } of the retiring layer
 * @param layers  [{ id, name }] of the replacement service
 */
export function matchLayer(old, layers) {
  const same = layers.find((layer) => layer.id === old.id);
  if (same && plain(same.name) === plain(old.name)) return same.id;
  const named = layers.filter((layer) => old.name && plain(layer.name) === plain(old.name));
  if (named.length === 1) return named[0].id;
  return layers.length === 1 ? layers[0].id : null;
}

/** Point a planned swap at another layer of the replacement service. */
export function setSwapLayer(plan, id) {
  plan.newUrl = `${serviceParts(plan.newUrl).root}/${id}`;
  plan.changes.find((change) => change.key === 'url').to = plan.newUrl;
}

/**
 * Which display settings a layer sets itself, as a list of names. These are what a change of
 * layer type would have to carry over; a layer with none takes everything from its service.
 */
export function layerSettings(node) {
  if (!node || typeof node !== 'object') return [];
  const definition = node.layerDefinition || {};
  const has = (value) => value !== undefined && value !== null && value !== '';
  return [
    ['rendering rule', node.renderingRule],
    ['mosaic rule', node.mosaicRule],
    ['band selection', node.bandIds],
    ['renderer', definition.drawingInfo?.renderer ?? node.renderer],
    ['filter', definition.definitionExpression],
    ['pop-up', node.popupInfo],
  ].filter(([, value]) => has(value)).map(([name]) => name);
}

/** Return a copy of doc with the changes applied at path. Nothing else is touched. */
export function applySwap(doc, path, changes) {
  const copy = structuredClone(doc);
  const node = nodeAt(copy, path);
  for (const change of changes) {
    if (JSON.stringify(node[change.key]) !== JSON.stringify(change.from)) throw new Error(`${change.key} is not what it was when the swap was planned`);
    node[change.key] = change.to;
  }
  return copy;
}

const OID = 'esriFieldTypeOID';

// Plain-language readings of the service properties that rule a swap out.
const SHAPES = { esriGeometryPoint: 'points', esriGeometryMultipoint: 'points', esriGeometryPolyline: 'lines', esriGeometryPolygon: 'areas' };
const NUMBERS = {
  U1: 'whole numbers 0 to 1', U2: 'whole numbers 0 to 3', U4: 'whole numbers 0 to 15', U8: 'whole numbers 0 to 255',
  S8: 'whole numbers -128 to 127', U16: 'whole numbers 0 to 65,535', S16: 'whole numbers -32,768 to 32,767',
  U32: 'large whole numbers', S32: 'large whole numbers', F32: 'decimal numbers', F64: 'decimal numbers',
};
const KINDS = {
  Thematic: 'categories or classes', Generic: 'not stated (a catch-all)', Elevation: 'elevations', Processed: 'imagery already coloured for display',
  Scientific: 'scientific measurements', VectorUV: 'direction and speed', VectorMagdir: 'direction and speed',
};
const kind = (type) => KINDS[String(type).replace('esriImageServiceDataType', '')] || String(type);
const EXPLAIN = {
  pixelType: (before, after) => `pixel values are stored as different kinds of number: ${NUMBERS[before] || before} in the retiring service, ` +
    `${NUMBERS[after] || after} in the replacement, so value ranges and colours set for the old layer will not fit`,
  bandCount: (before, after) => `the services have a different number of bands (${before} and ${after}), so a band combination chosen for the old layer may not exist`,
  serviceDataType: (before, after) => `the services are declared as different kinds of data: ${kind(before)} in the retiring service, ${kind(after)} in the replacement, ` +
    'so the pixel values may not mean the same thing and the layer may draw with the wrong colours and legend',
};
const tiled = (info) => /TilesOnly/i.test(info.capabilities || '');

function compareLayer(label, oldInfo, newInfo, out, layerId = null) {
  const block = (text) => { out.problems.push(text); out.blocking.push(text); };
  // The same layer can have another name in another service; a different name is worth a look.
  if (layerId === null && oldInfo.id !== undefined && oldInfo.name && newInfo.name && plain(oldInfo.name) !== plain(newInfo.name)) {
    out.notes.push(`The retiring layer is named "${oldInfo.name}" and the replacement layer (number ${newInfo.id ?? oldInfo.id}) is named "${newInfo.name}". ` +
      'Confirm these are the same layer.');
  }
  if ((oldInfo.geometryType || null) !== (newInfo.geometryType || null)) {
    const shape = (type) => SHAPES[type] || String(type).replace('esriGeometry', '').toLowerCase();
    block(`${label}the features are different shapes: ${shape(oldInfo.geometryType)} in the retiring service, ${shape(newInfo.geometryType)} in the replacement, ` +
      `so the layer's symbols cannot be reused (geometry type differs: ${oldInfo.geometryType} vs ${newInfo.geometryType})`);
  }
  for (const key of ['pixelType', 'bandCount', 'serviceDataType']) {
    if (oldInfo[key] !== newInfo[key]) block(`${label}${EXPLAIN[key](oldInfo[key], newInfo[key])} (${key} differs: ${oldInfo[key]} vs ${newInfo[key]})`);
  }
  if ((oldInfo.pixelType || newInfo.pixelType) && tiled(oldInfo) !== tiled(newInfo)) {
    block(`${label}one image service is tiled and the other is dynamic, so the layer type would have to change`);
  }
  const fields = new Map((newInfo.fields || []).map((field) => [field.name.toLowerCase(), field]));
  const brief = ({ name, alias, type }) => ({ name, alias: alias || name, type: type.replace('esriFieldType', '') });
  const oid = (info) => (info.fields || []).find((field) => field.type === OID)?.name || null;
  for (const field of oldInfo.fields || []) {
    if (field.type === OID) continue; // system row ID; its name varies between services
    const match = fields.get(field.name.toLowerCase());
    if (match && match.type === field.type) continue;
    const text = match ? `${label}field ${field.name} changes type` : `${label}field ${field.name} is missing`;
    out.problems.push(text);
    out.fields.push({
      name: field.name, issue: match ? 'type' : 'missing', text, layerId, old: brief(field), now: match ? brief(match) : null,
      options: (newInfo.fields || []).filter((other) => other.type !== OID).map(brief), oldOid: oid(oldInfo), newOid: oid(newInfo),
    });
  }
}

/**
 * Compare old and new service descriptions. For a single layer pass its JSON; for a whole
 * service pass the "/layers" response ({layers, tables}). "Same" means: every old layer exists
 * under the same id, with the same geometry, and every old field exists with the same type.
 * blocking lists the differences that rule a swap out; fields lists missing or retyped fields,
 * which matter only if the layer being swapped uses them.
 */
export function compareSchemas(oldInfo, newInfo) {
  const out = { problems: [], blocking: [], fields: [], notes: [] };
  const block = (text) => { out.problems.push(text); out.blocking.push(text); };
  const list = (info) => [...(info.layers || []), ...(info.tables || [])];
  if (oldInfo.layers || oldInfo.tables) {
    const next = new Map(list(newInfo).map((layer) => [layer.id, layer]));
    for (const layer of list(oldInfo)) {
      if (!next.has(layer.id)) block(`layer ${layer.id} (${layer.name}) is missing`);
      else compareLayer(`layer ${layer.id}: `, layer, next.get(layer.id), out, layer.id);
    }
    if (!list(oldInfo).length) block('the retiring service lists no layers to compare');
  } else if (oldInfo.fields || oldInfo.pixelType) {
    compareLayer('', oldInfo, newInfo, out);
  } else {
    block('nothing comparable was found in the retiring service description');
  }
  return { same: out.problems.length === 0, ...out };
}
