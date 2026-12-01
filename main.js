import { CLIENT_ID, VERSION } from './config.js';
import { accessToken, currentSession, signIn, signOut } from './auth.js';
import {
  DATA_LIMIT, itemBytes, itemData, itemInfo, itemMeta, jsonResources, layerOptions, loadLookup, orgUsers, pool, portalSelf, recordedDependents, schemaCheck,
  searchItems,
  topValues, typeCounts, updateItemData,
} from './arcgis.js';
import { describeUses, fieldUses, renameFields } from './fields.js';
import {
  cacheReferences, combinedConsumers, consumers, dependencyCache, dependencyCoverage, dependencyIndex, dependencyResult,
  explainReadError, prepareDependencyCache, recordReferences, referencedIds, scanOrganization, sharingLabel,
} from './dependencies.js';
import { readContent } from './content.js';
import { FIXABLE_TYPES, applySwap, findReferences, layerSettings, nodeAt, planSwap, pointer, replacementChain, serviceParts, setSwapLayer } from './match.js';
import { GROUPS, NOT_SCANNED, RESOURCE_TYPES, isKnownType, isScanned } from './types.js';
import { reportEntries } from './report.js';
import { reportReferences } from './references.js';
import { publisherContent, publisherText } from './description.js';

const $ = (id) => document.getElementById(id);
const state = { session: null, self: null, lookup: null, results: [], unread: [], scanned: 0, stop: false, busy: false, cache: dependencyCache(), dependencies: null, scanScope: null, report: null };
const reportDefaults = () => ({ type: '', owner: '', access: '', sort: 'scan' });

function h(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element && key !== 'list') element[key] = value;   // input.list is read-only
    else element.setAttribute(key, value);
  }
  element.append(...children.flat().filter((child) => child != null));
  return element;
}
const status = (message) => { $('status').textContent = message; };
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const itemLink = (id, label) => h('a', {
  href: `https://${state.self.urlKey}.${state.self.customBaseUrl}/home/item.html?id=${id}`, target: '_blank', rel: 'noopener',
}, label || id);

// ---- Sign-in and filters ------------------------------------------------------------------

async function start() {
  if (!CLIENT_ID) return status('Set CLIENT_ID in config.js first.');
  try {
    state.session = await currentSession();
  } catch (error) {
    status(error.message);
  }
  if (!state.session) {
    $('account').replaceChildren(h('button', { onclick: signIn }, 'Sign in with ArcGIS'));
    if (!$('status').textContent) status('Sign in to scan your content for items Esri is retiring in December 2026.');
    return;
  }
  status('Loading your account and the retirement list…');
  [state.self, state.lookup] = await Promise.all([portalSelf(state.session), loadLookup()]);
  const user = state.self.user;
  // The owner filter is for people who can also fix other members' items.
  state.admin = user.role === 'org_admin' || (user.privileges || []).includes('portal:admin:updateItems');
  $('account').replaceChildren(`${user.username}${state.admin ? ' (administrator)' : ''} · ${state.self.name} `,
    h('button', { onclick: signOut }, 'Sign out'), h('span', { class: 'meta' }, ` version ${VERSION}`),
    h('span', { id: 'auth-status', class: 'bad', role: 'status' }));
  const renew = () => { if (document.visibilityState === 'visible') void signedOut(); };
  document.addEventListener('visibilitychange', renew);
  window.addEventListener('focus', renew);
  setInterval(renew, 60000);
  status(`${count(state.lookup.byId.size, 'retiring item')} loaded, ${count(state.lookup.byUrl.size, 'distinct service URL')}.`);
  // Offer only the item types that exist in the content this person can scan.
  const scope = state.admin ? `orgid:${state.self.id}` : `owner:"${user.username}"`;
  const counts = await typeCounts(scope, state.session).then((found) => (found.size ? found : null), () => null);
  buildFilters(counts);
  if (state.admin) loadOwners();
}

/** Load the organization members without changing the selected scan scope. */
async function loadOwners() {
  const note = $('owner-status');
  note.replaceChildren('Loading organization users…');
  try {
    const users = [];
    for await (const user of orgUsers(state.session)) {
      users.push(user);
    }
    users.sort((a, b) => a.username.localeCompare(b.username));
    $('owners').append(...users.map((user) => h('option', { value: user.username },
      user.username + (user.fullName ? ` — ${user.fullName}` : ''))));
    note.textContent = `${count(users.length, 'organization user')} listed${users.length >= 10000 ? ' (list limit: 10,000)' : ''}.`;
  } catch (error) {
    note.replaceChildren(
      h('span', { class: 'bad' }, `Could not load the organization user list: ${error.message} `),
      h('button', { type: 'button', onclick: loadOwners }, 'Retry'));
  }
}

/** One collapsible group of type checkboxes with its own all/none buttons. */
function typeGroup(label, note, types, counts) {
  const boxes = types.map((type) => h('input', { type: 'checkbox', name: 'type', value: type, checked: true }));
  const set = (on) => () => boxes.forEach((box) => { box.checked = on; });
  return h('details', { class: 'group' },
    h('summary', {}, h('strong', {}, label), h('span', { class: 'meta' }, ` — reads ${note}`)),
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: set(true) }, 'All'), h('button', { type: 'button', onclick: set(false) }, 'None')),
    h('fieldset', {}, boxes.map((box, index) => h('label', {}, box, ` ${types[index]}`,
      counts ? h('span', { class: 'meta' }, ` ${(counts.get(types[index].toLowerCase()) || 0).toLocaleString()}`) : null))));
}

/**
 * counts: how many items of each type the signed-in user can scan, or null if that could not be
 * read. With counts, only types that exist in the content are offered.
 */
function buildFilters(counts) {
  const present = (type) => !counts || counts.has(type.toLowerCase());
  const groups = GROUPS.map((group) => typeGroup(group.label, group.note, group.types.filter(present), counts))
    .filter((group) => group.querySelector('input'));
  const other = counts ? [...counts.keys()].filter((type) => type && !isKnownType(type)).sort() : [];
  if (other.length) groups.push(typeGroup('Other types', 'item data when it is text or a zip file', other, counts));
  const skipped = NOT_SCANNED.map((group) => ({ ...group, types: group.types.filter((type) => counts && counts.has(type.toLowerCase())) }))
    .filter((group) => group.types.length);
  const setAll = (on) => () => $('filters').querySelectorAll('input[name=type]').forEach((box) => { box.checked = on; });

  $('filters').replaceChildren(
    h('p', { class: 'meta' }, 'These filters select items to check for retiring content.'),
    h('div', { class: 'row scan-scope' },
      state.admin
        ? h('div', { class: 'owner-filter' },
          h('label', {}, 'Owner ', h('select', { id: 'owners', name: 'owner', 'aria-describedby': 'owner-status' },
            h('option', { value: '' }, 'Whole organization'))),
          h('span', { id: 'owner-status', class: 'meta', role: 'status' }))
        : h('span', {}, 'Scanning content you own.'),
      h('label', {}, 'Sharing ', h('select', { name: 'access' },
        ...[['', 'Any'], ['private', 'Private'], ['shared', 'Groups only'], ['org', 'Organization'], ['public', 'Public']]
          .map(([value, label]) => h('option', { value }, label)))),
      h('label', {}, 'Title or tag contains ', h('input', { type: 'text', name: 'text' }))),
    h('div', { class: 'row' }, h('strong', {}, 'Item types'),
      h('button', { type: 'button', onclick: setAll(true) }, 'Select all'),
      h('button', { type: 'button', onclick: setAll(false) }, 'Deselect all')),
    ...groups,
    skipped.length ? h('details', { class: 'group' },
      h('summary', {}, h('span', { class: 'meta' }, `Not scanned: ${count(skipped.reduce((sum, group) => sum + group.types.length, 0), 'other type')} in this content`)),
      skipped.map((group) => h('p', { class: 'meta' }, `${group.types.join(', ')} — ${group.reason}.`))) : '',
    h('div', { class: 'row' },
      h('button', { type: 'submit', id: 'scan' }, 'Scan'),
      h('button', { type: 'button', id: 'stop', disabled: true, onclick: () => { state.stop = true; } }, 'Stop')),
  );
  $('filters').hidden = false;
  $('filters').addEventListener('submit', (event) => { event.preventDefault(); scan(); });
}

// ---- Scan ---------------------------------------------------------------------------------

function buildQuery(form) {
  const quote = (value) => `"${value.replace(/"/g, '')}"`;
  const owner = state.admin ? form.get('owner').trim() : state.self.user.username;
  const parts = [owner ? `owner:${quote(owner)}` : `orgid:${state.self.id}`];
  const types = form.getAll('type').filter(isScanned);
  parts.push(`(${types.map((type) => `type:${quote(type)}`).join(' OR ')})`);
  if (form.get('access')) parts.push(`access:${form.get('access')}`);
  if (form.get('text').trim()) parts.push(`(${form.get('text').trim()})`);
  return { q: parts.join(' AND '), types: new Set(types.map((type) => type.toLowerCase())), scope: { owner, access: form.get('access') || '' } };
}

async function scan() {
  if (state.busy) return;
  if (await signedOut() || state.busy) return;
  const { q, types, scope } = buildQuery(new FormData($('filters')));
  if (!types.size) return status('Choose at least one item type.');
  Object.assign(state, { results: [], unread: [], scanned: 0, stop: false, busy: true, dependencies: dependencyIndex(),
    scanScope: scope, report: reportDefaults() });
  prepareDependencyCache(state.cache, state.self.id, state.session.username);
  texts.clear();
  $('results').replaceChildren();
  buildReport();
  $('scan').disabled = true;
  $('stop').disabled = false;
  // Count first, so progress can be shown against a total. The scan still runs if the count fails.
  status('Counting the items to scan…');
  const counts = await typeCounts(q, state.session).catch(() => null);
  const total = counts ? [...types].reduce((sum, type) => sum + (counts.get(type) || 0), 0) : 0;
  const began = Date.now();
  const progress = () => status(`Scanned ${state.scanned.toLocaleString()}${total ? ` of ${total.toLocaleString()}` : ''} ${state.scanned === 1 && !total ? 'item' : 'items'}` +
    `${total ? ` (${Math.min(100, Math.floor(100 * state.scanned / total))}%)` : ''} — ${state.results.length} affected` +
    (state.unread.length ? `, ${state.unread.length} not fully read` : '') +
    (state.stop ? ' (stopping…)' : `${timeLeft(began, state.scanned, total)}…`));
  if (total) progress();
  try {
    let batch = [];
    const flush = async () => {
      await pool(batch, 6, async (item) => {
        if (state.stop) return;
        await scanItem(item);
        state.scanned += 1;
        progress();
      });
      batch = [];
    };
    for await (const item of searchItems(q, state.session)) {
      if (state.stop) break;
      if (!types.has(item.type.toLowerCase())) continue;   // search matches words, so "Web Map" also finds "Web Mapping Application"
      batch.push(item);
      if (batch.length >= 60) await flush();
    }
    await flush();
    status(`${state.stop ? 'Stopped' : 'Done'}: ${count(state.scanned, 'item')} scanned, ${state.results.length} affected` +
      (state.unread.length ? `, ${state.unread.length} not fully read (listed below; not confirmed clean)` : '') + '.');
  } catch (error) {
    status('Scan failed: ' + error.message);
  }
  if (state.results.length && !state.stop) {
    await runDependencyScan();
  } else {
    state.dependencies.status = state.stop ? 'stopped' : 'skipped';
    state.dependencies.finish();
  }
  state.busy = false;
  $('scan').disabled = false;
  $('stop').disabled = true;
  renderSummary();
}

async function runDependencyScan(force = false) {
  renderSummary();
  await scanOrganization(state.dependencies, {
    orgId: state.self.id, session: state.session, cache: state.cache, force,
    read: readReferences, stopped: () => state.stop,
    progress: () => {
      if ($('dependency-status')) $('dependency-status').textContent = dependencyCoverage(state.dependencies);
    },
  });
}

async function refreshDependencies() {
  if (state.busy || await signedOut() || state.busy) return;
  state.busy = true;
  state.stop = false;
  state.dependencies = dependencyIndex();
  state.report = { ...state.report, ranking: false, error: '' };
  texts.clear();
  for (const result of state.results) {
    Object.assign(result, { dependencies: state.dependencies, extras: null, recorded: null });
  }
  $('scan').disabled = true;
  $('stop').disabled = false;
  try {
    await runDependencyScan(true);
  } finally {
    state.busy = false;
    $('scan').disabled = false;
    $('stop').disabled = true;
    renderSummary();
  }
}

/** ", about 4 min left", from the pace so far. Empty until there is enough to judge by. */
function timeLeft(began, done, total) {
  const elapsed = Date.now() - began;
  if (!total || done < 20 || elapsed < 5000 || done >= total) return '';
  const minutes = (elapsed / done) * (total - done) / 60000;
  if (minutes < 1) return ', under a minute left';
  if (minutes < 90) return `, about ${Math.round(minutes)} min left`;
  const tens = Math.round(minutes / 10) * 10;
  return `, about ${Math.floor(tens / 60)} h${tens % 60 ? ` ${tens % 60} min` : ''} left`;
}

/** Everything readable in an item, as [{ name, text, doc }]. unread is called with each reason something was not read. */
async function readItem(item, unread) {
  const documents = [];
  try {
    const body = await itemBytes(item.id, state.session);
    if (body.tooLarge) {
      unread(`item data is ${Math.round(body.tooLarge / 1048576)} MB, over the ${DATA_LIMIT / 1048576} MB read limit`);
    } else {
      const content = await readContent(body.bytes);
      for (const entry of content.documents) documents.push({ name: entry.name, text: entry.text, doc: parse(entry.text) });
      if (content.unread) unread(content.unread);
    }
    if (RESOURCE_TYPES.has(item.type)) {
      const resources = await jsonResources(item.id, state.session);
      for (const entry of resources.documents) documents.push({ name: entry.name, text: entry.text, doc: parse(entry.text) });
      if (resources.skipped) unread(`${count(resources.skipped, 'resource file')} beyond the first ${resources.limit} not read`);
      if (resources.failed.length) unread(`${count(resources.failed.length, 'resource file')} could not be read (${resources.failed.join('; ')})`);
    }
  } catch (error) {
    unread(error.message);
  }
  return documents;
}

/** Read one item: its references to retiring items, the item IDs it mentions, and why anything was not read. */
async function inspect(item) {
  const reasons = [];
  const read = await readItem(item, (reason) => reasons.push(reason));
  const ids = referencedIds(item, read);
  const documents = [{ name: 'item URL', doc: { url: item.url || '' } }, ...read];
  const locations = documents.flatMap((document) =>
    findReferences(document.doc, state.lookup).map((location) => ({ ...location, document })));
  return { locations, references: reportReferences(item, locations), ids, reasons };
}

async function readReferences(item) {
  const reasons = [];
  const documents = await readItem(item, (reason) => reasons.push(reason));
  return { ids: referencedIds(item, documents), reasons };
}

/** Reuse successful reads only when the organization search returns the same item revision. */
function record(item, { ids, reasons }) {
  for (const reason of reasons) state.unread.push({ item, reason });
  cacheReferences(state.cache, item, { ids, reasons });
  if (state.dependencies.items.has(item.id)) recordReferences(state.dependencies, item, { ids, reasons });
}

/** Drop everything remembered about one item, before it is read again. */
function forget(id) {
  state.unread = state.unread.filter((entry) => entry.item.id !== id);
  state.cache.entries.delete(id);
  texts.delete(id);
}

async function scanItem(item) {
  const found = await inspect(item);
  record(item, found);
  if (!found.locations.length) return;
  const result = { item, locations: found.locations, references: found.references, dependencies: state.dependencies };
  state.results.push(result);
  $('results').append(renderItem(result));
  renderReport();
}

/** Read one listed item again, for changes made to it since the scan (in this tool or outside it). */
async function rescan(result, details, button, note) {
  button.disabled = true;
  button.textContent = 'Rescanning…';
  try {
    const item = await itemInfo(result.item.id, state.session);
    const found = await inspect(item);
    if (!state.results.includes(result)) return;   // a new full scan started meanwhile
    forget(item.id);
    record(item, found);
    Object.assign(result, { item, locations: found.locations, references: found.references, extras: null, recorded: null });
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const message = found.reasons.length
      ? h('span', { class: 'bad' }, `Rescanned at ${time}, but not fully read (${found.reasons.join('; ')}); ` +
        `${count(found.references.length, 'reference')} found in what was read.`)
      : h('span', { class: 'good' }, `Rescanned at ${time}: ` +
        (found.references.length ? `${count(found.references.length, 'reference')} to retiring items.` : 'no references to retiring items remain.'));
    const fresh = renderItem(result, message);
    details.replaceWith(fresh);
    fresh.open = details.open;
    if ($('summary')) renderSummary();
  } catch (error) {
    note.replaceChildren(h('span', { class: 'bad' }, `Not rescanned: ${error.message}`));
    button.disabled = false;
    button.textContent = 'Rescan this item';
  }
}

const usedBy = (result) => combinedConsumers(result.dependencies, result.item.id, result.recorded?.items);

/** Supplement content matches without silently treating an unavailable API as an empty result. */
async function recordedExtras(result) {
  const dependencies = result.dependencies, target = result.item;
  await dependencies.finished;
  const items = [], errors = [];
  try {
    const known = new Set([target.id, ...consumers(dependencies, target.id).map((entry) => entry.item.id)]);
    const ids = await recordedDependents(target.id, state.session);
    if (ids.length >= 100) errors.push('The supplemental ArcGIS dependency response reached its 100-item limit; more recorded consumers may exist.');
    await pool(ids.filter((id) => !known.has(id)), 4, async (id) => {
      try {
        const parent = dependencies.items.get(id) || await itemInfo(id, state.session);
        if (dependencies.items.has(id) || parent.orgId === state.self.id) items.push(parent);
        else if (!parent.orgId) errors.push(`Could not verify the organization of recorded consumer ${id}.`);
      } catch (error) {
        errors.push(`Recorded consumer ${id} could not be read: ${error.message}`);
      }
    });
  } catch (error) {
    errors.push(`ArcGIS-recorded dependencies could not be checked: ${error.message}`);
  }
  const found = { items, errors };
  if (result.dependencies === dependencies && result.item === target) result.recorded = found;
  return found;
}

const texts = new Map();
/** The readable text of an item, read once per page session. */
function itemText(item) {
  if (!texts.has(item.id)) texts.set(item.id, (async () => {
    const reasons = [];
    const documents = await readItem(item, (reason) => reasons.push(reason));
    if (reasons.length) throw new Error(`${item.title || item.id}: ${reasons.join('; ')}`);
    return documents.map((document) => document.text).join('\n');
  })());
  return texts.get(item.id);
}

/** Which of the items using this one mention any of the field names, as [{ item, hits: [[name, count]] }]. */
async function dependentMentions(result, names) {
  await result.dependencies.finished;
  const recorded = await (result.extras ??= recordedExtras(result));
  const items = usedBy(result).map((entry) => entry.item);
  const errors = [...recorded.errors];
  if (result.dependencies.status !== 'complete' || result.dependencies.unread.size) errors.push(dependencyCoverage(result.dependencies));
  const found = [];
  await pool(items, 4, async (item) => {
    try {
      const text = await itemText(item);
      const hits = names.map((name) => [name, (text.match(new RegExp(`(?<!\\w)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'g')) || []).length])
        .filter(([, times]) => times);
      if (hits.length) found.push({ item, hits });
    } catch (error) {
      errors.push(error.message);
    }
  });
  return { found, errors };
}

function parse(text) {
  try { return JSON.parse(text); } catch { return text; }
}

// ---- Results ------------------------------------------------------------------------------

function buildReport() {
  const select = (key, label, options) => h('label', {}, label, h('select', {
    id: `report-${key}`, onchange: (event) => { state.report[key] = event.target.value; renderReport(); },
  }, options.map(([value, text]) => h('option', { value }, text))));
  $('results').append(h('section', { id: 'report-controls', hidden: true, 'aria-label': 'Report filters and sorting' },
    h('div', { class: 'report-controls' },
      select('type', 'Item type', [['', 'All item types']]),
      !state.scanScope.owner ? select('owner', 'Owner', [['', 'All owners']]) : null,
      !state.scanScope.access ? select('access', 'Sharing', [['', 'All sharing levels']]) : null,
      select('sort', 'Sort by', [
        ['scan', 'Scan order'], ['used-desc', 'Used by: most first'], ['used-asc', 'Used by: fewest first'],
        ['views-desc', 'Views: most first'], ['views-asc', 'Views: fewest first'], ['title', 'Title: A to Z'],
      ]),
      h('button', { type: 'button', onclick: () => {
        Object.assign(state.report, reportDefaults());
        for (const [key, value] of Object.entries(reportDefaults())) {
          if ($(`report-${key}`)) $(`report-${key}`).value = value;
        }
        renderReport();
      } }, 'Reset report filters')),
    h('p', { id: 'report-count', role: 'status' }),
    h('p', { id: 'report-status', class: 'meta', role: 'status' })));
}

function renderReport() {
  if (!$('report-controls')) return;
  $('report-controls').hidden = !state.results.length;
  for (const key of ['type', 'owner', 'access']) {
    const select = $(`report-${key}`);
    if (!select) continue;
    const values = [...new Set([state.report[key], ...state.results.map(({ item }) => item[key])].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    if (JSON.stringify([...select.options].slice(1).map((option) => option.value)) !== JSON.stringify(values)) {
      select.replaceChildren(select.options[0], ...values.map((value) => h('option', { value }, key === 'access' ? sharingLabel(value) : value)));
      select.value = state.report[key];
    }
  }
  const entries = reportEntries(state.results, state.report, state.scanScope);
  const visible = new Set(entries.map(({ result }) => result));
  for (const result of state.results) result.element.hidden = !visible.has(result);
  for (const { result, views, usedBy: number, partial } of entries) {
    result.metrics.textContent = ` · ${views === null ? 'Views unknown' : `${views.toLocaleString()} ${views === 1 ? 'view' : 'views'}`}` +
      ` · Used by: ${number === null ? 'scan pending' : `${partial ? 'at least ' : ''}${count(number, 'item')}`}`;
    result.metrics.title = 'Distinct direct and indirect consuming items in accessible organization content.' +
      (partial ? ' Dependency checks are pending or some content could not be checked; see the scan status and item details.' : '');
  }
  const displayed = [...$('results').querySelectorAll('details.item:not([hidden])')];
  if (entries.some(({ result }, index) => result.element !== displayed[index])) {
    $('results').append(...entries.map(({ result }) => result.element));
  }
  $('report-count').textContent = `Showing ${entries.length} of ${state.results.length} report items` +
    (entries.length ? '.' : '. No items match these report filters.');
  if ($('export-csv')) $('export-csv').disabled = !!state.exporting || !entries.some(({ result }) => result.locations.length);
  const pending = ['pending', 'running'].includes(state.dependencies.status);
  $('report-status').textContent = state.report.error ? `Could not finish dependency ranking: ${state.report.error}`
    : state.report.sort.startsWith('used-') && pending ? 'Used by sorting will update when the organization dependency scan finishes.'
    : state.report.ranking ? 'Checking ArcGIS-recorded dependencies for all report items before finalizing Used by sorting…'
    : '"Used by" counts both direct and indirect references within parent items. Views are the ArcGIS item view count. The exported CSV respects the report filters and sort order.';
  void rankDependencies();
}

async function rankDependencies() {
  const report = state.report, dependencies = state.dependencies;
  if (!report.sort.startsWith('used-') || report.ranking || report.error || ['pending', 'running'].includes(dependencies.status)) return;
  const results = state.results.filter((result) => !result.recorded);
  if (!results.length) return;
  report.ranking = true;
  renderReport();
  try {
    await pool(results, 4, async (result) => {
      if (state.report !== report || state.dependencies !== dependencies) return;
      await (result.extras ??= recordedExtras(result));
    });
  } catch (error) {
    report.error = error.message;
  } finally {
    report.ranking = false;
    if (state.report === report && state.dependencies === dependencies) renderReport();
  }
}

function renderSummary() {
  for (const result of state.results) if (result.opened) result.showUses();
  const unread = state.unread.length ? h('details', {}, h('summary', {}, `${count(state.unread.length, 'item')} could not be fully read`),
    h('ul', {}, state.unread.map(({ item, reason }) => h('li', {}, itemLink(item.id, item.title), ` — ${reason}`)))) : null;
  const affected = state.results.filter((result) => result.locations.length).length;
  $('summary')?.remove();
  $('results').prepend(h('div', { id: 'summary' }, h('div', { class: 'summary' },
    h('strong', {}, count(affected, 'affected item')),
    affected ? h('button', { id: 'export-csv', onclick: (event) => exportCsv(event.target) }, 'Export CSV') : null,
    h('span', { id: 'dependency-status', role: 'status' }, dependencyCoverage(state.dependencies))),
    h('p', { class: 'meta' }, 'Dependency scan ignores the retirement filters above and scans all supported content in the Organization that you have permissions to view.'),
    affected ? h('div', { class: 'action dependency-cache' },
      h('span', { class: 'meta' }, 'The dependency scan only needs to run once per session. Click this button if you want to redo a full organization scan.'),
      h('button', { disabled: state.busy, onclick: refreshDependencies, title: 'Reread organization content without using the dependency cache; keep retirement results.' }, 'Clear dependency cache')) : '',
    state.dependencies.skipped.size ? h('details', {},
      h('summary', {}, `Not scanned for dependencies: ${count(state.dependencies.skipped.size, 'unsupported type')}:`),
      h('ul', {}, [...state.dependencies.skipped].map(([type, number]) => h('li', {}, `${type} (${number})`)))) : '',
    state.dependencies.unread.size ? h('details', {},
      h('summary', {}, `${count(state.dependencies.unread.size, 'item')} could not be fully read by the dependency scan`),
      h('ul', {}, [...state.dependencies.unread.values()].map(({ item, reasons }) => h('li', {}, itemLink(item.id, item.title),
        ` — ${reasons.map(explainReadError).join('; ')}`)))) : '',
    state.dependencies.estimateError ? h('div', { class: 'bad' }, `Could not estimate dependency scan time: ${explainReadError(state.dependencies.estimateError)}`) : '',
    unread || ''));
  renderReport();
}

const dataDocument = (result) => result.locations.find((location) => location.document.name === 'data')?.document;
const readySwaps = (result) => result.locations.filter((location) => location.ready);

function renderItem(result, message) {
  const { item } = result;
  result.metrics = h('span');
  const list = h('div');
  const note = h('span', {}, message);
  const again = h('button', { onclick: () => rescan(result, details, again, note) }, 'Rescan this item');
  const uses = h('div', { class: 'location' });
  const fixable = FIXABLE_TYPES.has(item.type);
  const all = h('button', { hidden: true, onclick: () => save(result, readySwaps(result).map((location) => ({ location, ...location.ready() }))) });
  const undo = h('button', { hidden: true, onclick: () => restore(result, result.backup.text, 'the backup taken before the first swap', note) }, 'Undo: restore the backup');
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  file.addEventListener('change', async () => {
    const [chosen] = file.files;
    file.value = '';
    if (chosen) restore(result, await chosen.text(), `the file "${chosen.name}"`, note, chosen.name);
  });
  const details = h('details', { class: 'item' },
    h('summary', {},
      h('span', { class: 'title' }, item.title),
      h('span', { class: 'meta' }, `${item.type} · ${item.owner} · ${item.access} · ${result.references.length ? count(result.references.length, 'reference') : 'no references left'}` +
        (result.references.length !== result.locations.length ? ` · ${count(result.locations.length, 'storage location')}` : ''), result.metrics)),
    h('div', { class: 'location' },
      h('div', { class: 'action' }, itemLink(item.id, 'Open item page'), again, all, undo,
        fixable ? h('button', { onclick: () => file.click() }, 'Restore from a backup file…') : null, file),
      note),
    uses,
    list);
  result.showUses = () => {
    const dependencies = result.dependencies, target = result.item;
    const name = (entry) => [itemLink(entry.id, entry.title), h('span', { class: 'meta' },
      ` ${entry.type || 'Type unknown'} · ${entry.owner || 'Owner unknown'} · ${sharingLabel(entry.access)}`)];
    const draw = (recorded) => {
      if (result.dependencies !== dependencies || result.item !== target) return;
      const found = combinedConsumers(dependencies, target.id, recorded?.items);
      uses.replaceChildren(
        h('strong', {}, 'Dependencies — organization-wide'),
        h('div', {}, dependencyResult(dependencies, found.length, recorded)),
        found.length ? h('ul', { class: 'problems' }, found.map(({ item: other, via, recorded: fromArcGIS }) => h('li', {}, name(other),
          via.length ? [' — through ', ...via.flatMap((parent, index) => [index ? ' → ' : '', itemLink(parent.id, parent.title)])]
            : fromArcGIS ? ' — recorded by ArcGIS' : ' — direct'))) : '',
        ...(recorded?.errors || []).map((error) => h('div', { class: 'bad' }, explainReadError(error))));
    };
    draw(result.recorded);
    result.extras ??= recordedExtras(result);
    result.extras.then((recorded) => {
      draw(recorded);
      if (state.results.includes(result)) renderReport();
    });
  };
  result.fill = () => list.replaceChildren(...result.references.map((reference) => renderReference(result, reference)));
  result.refresh = () => {
    const ready = readySwaps(result).length;
    all.hidden = ready < 2;
    all.textContent = `Apply all ${ready} swaps that are ready`;
    undo.hidden = !result.backup || !dataDocument(result) || result.backup.text === dataDocument(result).text;
  };
  // Build the item's contents and start its checks. Runs once, when the item is first opened or exported.
  result.open = () => {
    if (details.dataset.filled) return;
    details.dataset.filled = '1';
    result.opened = true;
    result.showUses();
    result.fill();
    result.refresh();
  };
  details.addEventListener('toggle', () => { if (details.open) result.open(); });
  result.element = details;
  return details;
}

function describe(location) {
  const names = location.candidates.slice(0, 3).flatMap((entry, index) => [index ? ', ' : '', itemLink(entry.id, entry.title)]);
  const more = location.candidates.length > 3 ? ` and ${location.candidates.length - 3} more` : '';
  return location.retiring ? ['Retiring: ', ...names]
    : [`This layer's service is shared by ${location.candidates.length} retiring items, and the layer does not say which one it came from: `, ...names, more];
}

/** Title plus a warning when the item is itself on its way out. */
function targetLabel(item) {
  const superseded = item.deprecated || item.newVersionId;
  return item.title + (superseded ? ` — also deprecated${item.retires ? `, retires ${item.retires}` : ''}` : '');
}

/** A retirement notice can point to "a similar item" where there is no one-to-one replacement. */
function similarNote(id) {
  const similar = state.lookup.items.get(id)?.similarId;
  if (!similar) return '';
  const item = state.lookup.items.get(similar);
  return ` Its retirement notice points to a similar item instead of a one-to-one replacement: ${item ? item.title : 'not public'} (${similar}). Read the notice before switching.`;
}

const publisherPage = (entry) => `https://www.arcgis.com/home/item.html?id=${entry.id}`;

function publisherGuidance(location) {
  return location.candidates.filter((entry) => entry.description).map((entry) => {
    const content = publisherContent(entry.description, publisherPage(entry));
    const paragraphs = [...content.querySelectorAll('p,li')].filter((node) => !node.querySelector('p,li'));
    const notices = paragraphs.filter((node) => {
      const text = node.textContent.toLowerCase();
      return ['retir', 'replac', 'supersed', 'migrat'].some((word) => text.includes(word));
    });
    return h('section', { class: 'publisher-guidance' },
      h('strong', {}, 'Publisher guidance — ', itemLink(entry.id, entry.title)),
      notices.map((node) => node.cloneNode(true)),
      h('details', { open: !notices.length && !entry.replacementIds.length },
        h('summary', {}, 'Full publisher description'), content));
  });
}

function renderReference(result, reference) {
  if (!reference.nodeId && !reference.resourceId) return renderLocation(result, reference.location);
  const { location, copies, nodeId, resourceId, title } = reference;
  location.status = replacementNote(location) + (nodeId
    ? ' Edit this node in the StoryMap editor, then republish and rescan. Any remaining saved copies will still be reported.'
    : ' No linked node was found for this saved resource. Review the StoryMap and its saved content, then rescan.');
  return h('div', { class: 'location reference' },
    h('div', {}, title ? h('strong', {}, title + ' ') : '', h('code', {}, nodeId ? `Node ${nodeId}` : `Saved resource ${resourceId}`)),
    h('div', {}, describe(location)),
    h('div', {}, location.status),
    publisherGuidance(location),
    h('details', { class: 'storage-locations' },
      h('summary', {}, count(copies.length, 'storage location')),
      h('ul', {}, copies.map((copy) => h('li', {}, h('code', {}, `${copy.document.name} ${pointer(copy.path)}`))))));
}

function renderLocation(result, location) {
  const node = typeof location.document.doc === 'object' ? nodeAt(location.document.doc, location.path) : null;
  const body = h('div', { class: 'body' });
  const row = h('div', { class: 'location' },
    h('div', {}, node && node.title ? h('strong', {}, node.title + ' ') : null,
      h('code', {}, `${location.document.name} ${pointer(location.path)}`)),
    h('div', {}, describe(location)),
    body,
    publisherGuidance(location));

  if (location.document.name !== 'data' || !FIXABLE_TYPES.has(result.item.type)) {
    location.status = replacementNote(location) + ' This location is reported only; fix it in the item\'s own editor.';
    body.append(location.status);
    return row;
  }
  // The direct replacement may itself be deprecated; let the user step to it or jump to the latest.
  const chain = replacementChain(location.candidates[0], state.lookup);
  // layer: the replacement layer the user picked, when the tool could not match one by name.
  const show = (target, chosen = false, layer = null) => body.replaceChildren(
    ...renderSwap(result, location, node, target, target === chain[0], chosen, layer, (id) => show(target, chosen, id)));
  if (chain.length > 1) {
    const step = (index) => (index === chain.length - 1 ? 'Latest version' : index === 0 ? 'Next version' : 'Later version');
    const select = h('select', {}, chain.map((item, index) => h('option', {}, `${step(index)}: ${targetLabel(item)}`)));
    select.addEventListener('change', () => show(chain[select.selectedIndex]));
    row.insertBefore(h('label', {}, 'Replace with ', select), body);
  }
  // One retiring item can be replaced by several; the user picks which one this layer becomes.
  const listed = location.candidates[0].replacementIds;
  if (listed.length > 1) {
    const select = h('select', {}, h('option', { value: '' }, `Choose one of ${listed.length}…`),
      listed.map((id) => {
        const item = state.lookup.items.get(id);
        return h('option', { value: id, disabled: !item }, item ? targetLabel(item) : `${id} (not public; cannot be read)`);
      }));
    select.addEventListener('change', () => show(state.lookup.items.get(select.value)));
    row.insertBefore(h('label', {}, 'Replace with ', select), body);
  }
  show(chain[0]);
  row.append(ownChoice(show));
  return row;
}

/** Let the user name a replacement item themselves; it gets the same checks as a listed one. */
function ownChoice(show) {
  const input = h('input', { type: 'text', placeholder: 'item ID or item page address' });
  const message = h('span', { class: 'bad' });
  const check = async () => {
    const id = (input.value.toLowerCase().match(/[0-9a-f]{32}/) || [])[0];
    if (!id) return message.replaceChildren('That does not contain an item ID.');
    message.replaceChildren('');
    try {
      show(state.lookup.items.get(id) || await itemMeta(id, state.session), true);
    } catch (error) {
      message.replaceChildren(`That item could not be read (${error.message}).`);
    }
  };
  return h('details', {}, h('summary', { class: 'meta' }, 'Use a different replacement item'),
    h('div', { class: 'action' }, input, h('button', { onclick: check }, 'Check it'), message));
}

const shown = (value) => (typeof value === 'string' ? value : value === undefined ? '(not set)' : JSON.stringify(value));
const describeChange = (change) => `${change.key}: ${change.note || `${shown(change.from)} → ${shown(change.to)}`}`;

/**
 * A layer takes settings it does not set itself from the item it was added from. When a swap
 * changes only that item, write the old item's rendering rule into the layer so it keeps
 * drawing the same way.
 */
async function keepInherited(plan, location, node) {
  if (!location.retiring || node.renderingRule !== undefined) return;
  const data = parse(await itemData(location.retiring.id, state.session));
  if (data && data.renderingRule !== undefined) {
    plan.changes.push({ key: 'renderingRule', from: undefined, to: data.renderingRule });
  }
}

function renderSwap(result, location, node, target, direct, chosen, layer = null, pickLayer = () => {}) {
  const run = (location.run = {});   // a later choice in the version picker supersedes this one
  location.ready = null;
  location.checked = null;   // settles when this location's status is final
  result.refresh();
  const action = h('div', { class: 'action' });
  const plan = planSwap(location, node, state.lookup, target, chosen);
  location.status = plan.fixable ? 'Swap possible, schema not checked' : plan.reason;
  if (!plan.fixable) {
    action.append(plan.reason, chosen ? '' : similarNote(location.candidates[0].id),
      chosen || location.candidates[0].replacementIds.length ? '' : ' There is nothing to swap to. If you know of a suitable item, name it under "Use a different replacement item"; ' +
        'otherwise expect this layer to stop drawing once the service is retired.');
    return [action];
  }
  const superseded = plan.replacement.deprecated || plan.replacement.newVersionId;
  const several = location.candidates[0].replacementIds.length;
  const changeBox = h('div', { class: 'change' });
  const showChanges = () => changeBox.replaceChildren(...plan.changes.map((change) => h('div', {}, describeChange(change))));
  const checks = h('div', { class: 'checks' });
  const layerBox = h('div', { class: 'action' });
  const parts = [
    h('div', {}, 'Replacement: ', itemLink(plan.replacement.id, plan.replacement.title),
      chosen ? ' — chosen by you, not listed by Esri.' : direct ? sourceNote(location.candidates[0])
        : several > 1 ? ` — one of the ${several} replacements Esri lists. This layer becomes that one only; add the others to the map by hand if you need them.` : ''),
    superseded ? h('div', { class: 'bad' }, `This replacement is itself deprecated${plan.replacement.retires ? ` and retires ${plan.replacement.retires}` : ''}.`) : null,
    similarNote(plan.replacement.id) ? h('div', {}, similarNote(plan.replacement.id).trim()) : null,
    plan.replacement.urlNote ? h('div', { class: 'bad' }, plan.replacement.urlNote) : null,
    changeBox,
    layerBox,
    checks,
    action,
  ].filter(Boolean);
  showChanges();
  action.append(plan.sameService ? 'Reading the retiring item…' : 'Comparing schemas…');
  const check = plan.sameService
    ? keepInherited(plan, location, node).then(() => { showChanges(); return { same: true, blocking: [], fields: [], notes: [] }; })
    : chooseLayer().then(() => schemaCheck(plan.oldUrl, plan.newUrl, state.session));
  // Layer numbers do not carry over between services: find the replacement's layer by name, or ask.
  async function chooseLayer() {
    if (serviceParts(plan.oldUrl).layer === null) return;
    const options = await layerOptions(plan.oldUrl, plan.newUrl, state.session);
    const use = layer ?? options.pick;
    if (options.layers.length > 1) {
      const select = h('select', {}, use === null ? h('option', { value: '' }, 'Choose a layer…') : null,
        options.layers.map((option) => h('option', { value: String(option.id), selected: option.id === use }, `${option.id} — ${option.name}`)));
      select.addEventListener('change', () => { if (select.value !== '') pickLayer(Number(select.value)); });
      layerBox.replaceChildren(h('label', {}, `Layer in the replacement service to use for "${options.oldName}" `, select),
        use === null ? '' : h('span', { class: 'meta' }, layer === null ? ' matched by name' : ' chosen by you'));
    }
    if (use === null) {
      throw Object.assign(new Error(`The replacement service has ${options.layers.length} layers and none is named like "${options.oldName}"; choose one.`), { choose: true });
    }
    setSwapLayer(plan, use);
    showChanges();
  }
  location.checked = check.then((schema) => {
    if (location.run !== run) return;
    if (schema.blocking.length) {
      location.status = 'Not compatible: ' + schema.blocking.join('; ');
      action.replaceChildren(h('div', {}, h('span', { class: 'bad' }, 'Not compatible — not offered as a swap.'),
        h('ul', { class: 'problems' }, schema.blocking.slice(0, 8).map((problem) => h('li', {}, problem)),
          schema.blocking.length > 8 ? h('li', {}, `…and ${schema.blocking.length - 8} more`) : null)));
      return;
    }
    // A missing or retyped field matters only where this layer's own settings use it.
    const used = schema.fields.map((field) => ({ field, uses: fieldUses(node, field.name) }));
    const unused = used.filter((entry) => !entry.uses.length).map((entry) => entry.field.name);
    const retyped = used.filter((entry) => entry.uses.length && entry.field.issue === 'type');
    const missing = used.filter((entry) => entry.uses.length && entry.field.issue === 'missing');
    const selects = missing.map(({ field }) => fieldPicker(field));
    checks.replaceChildren(
      ...schema.notes.map((note) => h('div', { class: 'bad' }, note)),
      unused.length ? h('div', {}, `Not in the replacement, or a different type there, but not used by this layer's own settings: ${unused.join(', ')}. ` +
        'Organization consumers are checked for them below, within your account permissions and readable content.') : '',
      ...retyped.map(({ field, uses }) => h('div', { class: 'bad' },
        `Field ${field.name} is used by this layer's ${describeUses(uses)} and changes type (${field.old.type} to ${field.now.type}). Check the layer after swapping.`)),
      ...missing.map(({ field, uses }, index) => h('div', { class: 'action' },
        h('span', { class: 'bad' }, `Field ${field.name} (“${field.old.alias}”, ${field.old.type}) is used by this layer's ${describeUses(uses)} and is not in the replacement.`),
        h('label', {}, 'Use instead ', selects[index].select), selects[index].compare, selects[index].values)));

    // Other items that use this one can filter or style the layer by the same fields.
    if (schema.fields.length) {
      const others = h('div', {}, 'Checking the items that use this one for these fields…');
      checks.append(others);
      dependentMentions(result, schema.fields.map((field) => field.name)).then(({ found, errors }) => others.replaceChildren(
        ...(found.length
          ? [h('span', { class: 'bad' }, 'Items that use this one mention these fields. They are not changed by a swap; check each by hand:'),
            h('ul', { class: 'problems' }, found.map(({ item: other, hits }) => h('li', {}, itemLink(other.id, other.title),
              ` — ${sharingLabel(other.access)} — ${hits.map(([name, times]) => `${name} ×${times}`).join(', ')}`)))]
          : ['No matching field names found in the consumer content that could be checked.']),
        ...errors.map((error) => h('div', { class: 'bad' }, `Consumer field check incomplete: ${error}`))),
      (error) => others.replaceChildren(`The items that use this one could not be checked: ${error.message}`));
    }

    // Renaming is on by default, except when only the item changes and the layer is otherwise the same.
    const rename = h('input', { type: 'checkbox', checked: !plan.sameService });
    const title = h('input', { type: 'text', value: plan.replacement.title || '' });
    const button = h('button', {}, 'Apply swap');
    const changes = () => {
      const list = [...plan.changes];
      const mapping = Object.fromEntries(missing.map(({ field }, index) => [field.name, selects[index].select.value]).filter(([, to]) => to !== KEEP));
      const renamed = renameFields(node, mapping);
      for (const key of Object.keys(node)) {
        if (['url', 'itemId', 'title'].includes(key) || JSON.stringify(node[key]) === JSON.stringify(renamed[key])) continue;
        const fields = Object.entries(mapping).filter(([from]) => fieldUses({ [key]: node[key] }, from).length);
        list.push({ key, from: node[key], to: renamed[key], note: fields.map(([from, to]) => `field ${from} → ${to}`).join(', ') });
      }
      if (rename.checked && title.value !== node.title) list.push({ key: 'title', from: node.title, to: title.value });
      return list;
    };
    const update = () => {
      const decided = selects.every(({ select }) => select.value);
      button.disabled = !decided;
      location.ready = decided && !location.done ? () => ({ changes: changes(), action }) : null;
      result.refresh();
    };
    selects.forEach(({ select }) => select.addEventListener('change', update));
    button.addEventListener('click', () => save(result, [{ location, changes: changes(), action }]));
    const clean = !schema.fields.length;
    location.status = (clean ? 'Same schema; swap offered' : 'Schema differs; swap offered with caveats: ' + schema.problems.join('; ')) +
      (schema.notes.length ? '; layer names differ, confirm it is the same layer' : '');
    action.replaceChildren(
      h('span', { class: 'good' }, plan.sameService ? 'Same service; the layer keeps its URL.' : clean ? 'Same schema.' : 'Schema differs; see above.'),
      h('label', {}, rename, node.title ? ` Rename layer "${node.title}" to` : ' Name the layer'), title, button);
    update();
  }).catch((error) => {
    if (location.run !== run) return;
    if (error.choose) {
      location.status = error.message;
      action.replaceChildren(error.message);
      return;
    }
    location.status = 'Schema could not be compared: ' + error.message;
    action.replaceChildren(h('span', { class: 'bad' }, `Schema could not be compared (${error.message}) — not offered as a swap.`));
  });
  return parts;
}

const KEEP = '(keep)';

/**
 * A choice of replacement field for one the layer uses and the new service lacks. A field with
 * the same alias and type is preselected; anything else is left for the user to decide.
 */
function fieldPicker(field) {
  const same = (option) => option.alias.toLowerCase() === field.old.alias.toLowerCase();
  const sure = field.options.filter((option) => same(option) && option.type === field.old.type);
  const select = h('select', {},
    h('option', { value: '' }, 'Choose…'),
    field.options.map((option) => h('option', { value: option.name, selected: sure.length === 1 && option === sure[0] },
      `${option.name} — “${option.alias}”, ${option.type}${same(option) ? ' (same alias)' : ''}`)),
    h('option', { value: KEEP }, 'Nothing: leave the layer naming the old field (that setting will stop working)'));
  const values = h('span', { class: 'meta' });
  const list = (rows) => rows.map((row) => `${row.value === null || String(row.value).trim() === '' ? '(blank)' : row.value} ×${Number(row.count).toLocaleString()}`).join(', ') || '(no rows)';
  const compare = h('button', {}, 'Compare values');
  compare.addEventListener('click', async () => {
    const to = select.value && select.value !== KEEP ? select.value : null;
    values.replaceChildren('Reading…');
    try {
      const session = state.session;
      const [before, after] = await Promise.all([
        topValues(field.oldLayer, field.name, field.oldOid, session), to ? topValues(field.newLayer, to, field.newOid, session) : null]);
      values.replaceChildren(`Most common values — ${field.name}: ${list(before)}` + (after ? `. ${to}: ${list(after)}` : '. Choose a field to compare it with.'));
    } catch (error) {
      values.replaceChildren(`Values could not be read (${error.message}).`);
    }
  });
  return { select, compare, values };
}

/** Say where the replacement came from when it is not simply the Esri replacement table's. */
function sourceNote(entry) {
  if (entry.replacementSource === 'suggestion') {
    return ` — suggested by this tool, not by Esri (the table says "${entry.tableText}"). ${entry.suggestionNote}`;
  }
  if (entry.replacementSource === 'description') {
    return ` — taken from the "new version" link in the retiring item's description; Esri's table says "${entry.tableText}".`;
  }
  return entry.alternateId ? ` — taken from Esri's table; the item linked in the description (${entry.alternateId}) could not be read.` : '';
}

function replacementNote(location) {
  const entry = location.candidates[0];
  if (!entry.replacementIds.length) return `Esri's table lists no replacement ArcGIS item: "${entry.replacementNote}".` + similarNote(entry.id);
  const chain = replacementChain(entry, state.lookup);
  const latest = chain.length > 1 ? ` Latest version: ${chain.at(-1).title} (${chain.at(-1).id}).` : '';
  return `Replacement: ${chain[0] ? targetLabel(chain[0]) : entry.replacementIds[0]} (${entry.replacementIds.join(', ')})${sourceNote(entry) || '.'}${latest}${similarNote(entry.replacementIds[0])}`;
}

// ---- Save swaps, undo ---------------------------------------------------------------------

const backupName = (item, label = 'before') => `${item.id}-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

/** Apply one or more planned swaps to an item in a single save. entries: [{ location, changes, action }]. */
async function save(result, entries) {
  const { item } = result;
  const document = entries[0].location.document;
  const layerName = (location) => nodeAt(document.doc, location.path)?.title || pointer(location.path);
  const summary = entries.map((entry) => (entries.length > 1 ? `${layerName(entry.location)}\n` : '') + entry.changes.map(describeChange).join('\n')).join('\n\n');
  const backup = result.backup ? `The backup downloaded earlier (${result.backup.name}) still holds the item as it was before the first swap.`
    : 'A copy of the current item data is downloaded first.';
  if (!confirm(`Save ${count(entries.length, 'swap')} to "${item.title}"?\n\n${summary}\n\n${backup}`)) return;
  const each = (fn) => entries.forEach(fn);
  each((entry) => entry.action.replaceChildren('Saving…'));
  try {
    const session = state.session;
    const current = await itemData(item.id, session);
    if (current !== document.text) throw new Error('The item changed since it was read. Use "Rescan this item", then fix it.');
    if (/[:\[,]\s*-?\d{16,}/.test(current)) throw new Error('The item data holds numbers too large to rewrite safely in a browser. Fix it by hand.');
    if (!result.backup) {
      result.backup = { text: current, name: backupName(item) };
      download(result.backup.name, current);
    }
    const next = entries.reduce((doc, entry) => applySwap(doc, entry.location.path, entry.changes), document.doc);
    await updateItemData(item, JSON.stringify(next), session);
    const savedText = await itemData(item.id, session);
    const savedDoc = JSON.parse(savedText);
    const wrong = entries.flatMap((entry) => {
      const saved = nodeAt(savedDoc, entry.location.path) || {};
      return entry.changes.filter((change) => JSON.stringify(saved[change.key]) !== JSON.stringify(change.to)).map((change) => change.key);
    });
    if (wrong.length) throw new Error(`Saved, but reading the item back did not show: ${wrong.join(', ')}. Check the item.`);
    Object.assign(document, { text: savedText, doc: savedDoc });
    each((entry) => {
      Object.assign(entry.location, { status: 'Fixed and read back', ready: null, done: true });
      entry.action.replaceChildren(h('span', { class: 'good' }, 'Saved and read back. Open the item to confirm it draws correctly.'));
    });
  } catch (error) {
    each((entry) => {
      Object.assign(entry.location, { status: 'Apply failed: ' + error.message, ready: null });
      entry.action.replaceChildren(h('span', { class: 'bad' }, error.message));
    });
  }
  result.refresh();
}

/** Put back an earlier copy of the item data: the backup held in memory, or a downloaded backup file. */
async function restore(result, text, label, note, fileName) {
  const { item } = result;
  const say = (message, good) => note.replaceChildren(h('span', { class: good ? 'good' : 'bad' }, message));
  try {
    const wanted = JSON.parse(text);
    if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted)) throw new Error('not item data');
    const odd = fileName && !fileName.startsWith(item.id) ? `\n\nThe file name does not start with this item's ID (${item.id}). Make sure it is a backup of this item.` : '';
    if (!confirm(`Replace the data of "${item.title}" with ${label}?\n\nEvery change made to the item since then is lost, including changes made outside this tool.${odd}`)) return;
    const session = state.session;
    const document = dataDocument(result);
    const current = await itemData(item.id, session);
    // Keep a copy of anything this tool does not already hold before overwriting it.
    if (current !== result.backup?.text && (fileName || current !== document?.text)) download(backupName(item, 'before-restore'), current);
    await updateItemData(item, text, session);
    const savedText = await itemData(item.id, session);
    if (JSON.stringify(JSON.parse(savedText)) !== JSON.stringify(wanted)) throw new Error('Saved, but reading the item back did not match the backup. Check the item.');
    // Start over on this item: its references are whatever the restored data holds.
    const restored = { name: 'data', text: savedText, doc: JSON.parse(savedText) };
    result.locations = [
      ...result.locations.filter((location) => location.document.name !== 'data'),
      ...findReferences(restored.doc, state.lookup).map((location) => ({ ...location, document: restored })),
    ];
    result.references = reportReferences(result.item, result.locations);
    result.fill();
    result.refresh();
    say('Restored and read back. Open the item to confirm it draws correctly.', true);
  } catch (error) {
    say(`Not restored: ${error.message}`);
  }
}

function download(name, text, type = 'application/json') {
  const link = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/** Date and time in UTC for a file name, as 2026-11-15T0019Z. */
const fileStamp = (date = new Date()) => date.toISOString().slice(0, 16).replace(':', '') + 'Z';

/** Renew without resetting the page; a failed renewal still leaves results available to export. */
async function signedOut() {
  try {
    await accessToken(state.session);
    $('auth-status').textContent = '';
    return false;
  } catch (error) {
    $('auth-status').textContent = ` Sign-in renewal failed: ${error.message} Results are kept on this page. ` +
      'If another sign-in is needed, export before signing out.';
    return true;
  }
}

/** The settings a layer sets itself, for the CSV. Blank where the location is not a layer this tool could change. */
function settingsCell(item, location) {
  if (location.document.name !== 'data' || !FIXABLE_TYPES.has(item.type)) return '';
  const node = nodeAt(location.document.doc, location.path);
  if (!node || typeof node !== 'object' || typeof node.url !== 'string') return '';
  return layerSettings(node).join('; ') || 'none';
}

async function exportCsv(button) {
  if (state.exporting) return;
  state.exporting = true;
  // Items never opened have no status yet: run their checks first, a few items at a time.
  const filters = { ...state.report }, scope = state.scanScope;
  const results = reportEntries(state.results, filters, scope).map(({ result }) => result).filter((result) => result.locations.length);
  button.disabled = true;
  let checked = 0;
  try {
    if (results.length) {
      button.textContent = 'Waiting for organization-wide used by…';
      await results[0].dependencies.finished;
    }
    // With an expired sign-in the checks would all fail; export what is already known instead.
    if (!await signedOut()) await pool(results, 4, async (result) => {
      result.open();
      await (result.extras ??= recordedExtras(result));
      await Promise.all(result.locations.map((location) => location.checked));
      checked += 1;
      button.textContent = `Checking ${checked} of ${results.length}…`;
    });
  } finally {
    state.exporting = false;
    button.disabled = false;
    button.textContent = 'Export CSV';
    renderReport();
  }
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = [['item_id', 'title', 'type', 'owner', 'sharing', 'source_document', 'source_location', 'retiring_ids', 'retiring_titles', 'replacement_ids', 'replacement_reference', 'latest_version_id', 'status', 'layer_settings', 'used_by', 'used_by_details', 'used_by_coverage', 'story_node', 'storage_locations', 'publisher_guidance']];
  for (const { result } of reportEntries(results, filters, scope)) {
    const { item } = result;
    const parents = new Map(usedBy(result).map(({ item: parent, via, recorded }) => [parent.id, {
      id: parent.id, title: parent.title, type: parent.type, owner: parent.owner, sharing: sharingLabel(parent.access),
      via: via.map((entry) => entry.id), source: recorded ? 'ArcGIS' : 'content',
    }]));
    const coverage = [dependencyCoverage(result.dependencies),
      'Limited to accessible, supported organization content.',
      ...[...result.dependencies.skipped].map(([type, number]) => `Excluded: ${type} (${number}).`),
      ...(result.recorded?.errors || (result.recorded ? [] : ['ArcGIS-recorded dependencies not checked.']))].join(' ');
    for (const { location, copies, nodeId } of result.references) {
      rows.push([item.id, item.title, item.type, item.owner, item.access, location.document.name, pointer(location.path),
        location.candidates.map((entry) => entry.id).join(' '), location.candidates.map((entry) => entry.title).join(' | '),
        [...new Set(location.candidates.flatMap((entry) => entry.replacementIds))].join(' '),
        [...new Set(location.candidates.filter((entry) => entry.replacementIds.length).map((entry) => entry.replacementSource))].join('; '),
        replacementChain(location.candidates[0], state.lookup).at(-1)?.id || '',
        location.status || 'Not checked', settingsCell(item, location), [...parents.keys()].join(' '),
        JSON.stringify([...parents.values()]), coverage, nodeId || '',
        JSON.stringify(copies.map((copy) => ({ document: copy.document.name, location: pointer(copy.path) }))),
        location.candidates.filter((entry) => entry.description).map((entry) =>
          `${entry.title}: ${publisherText(entry.description, publisherPage(entry))}`).join('\n\n')]);
    }
  }
  download(`${fileStamp()}_ago-retiring-item-references.csv`, rows.map((row) => row.map(cell).join(',')).join('\r\n'), 'text/csv');
}

start().catch((error) => status('Could not start: ' + error.message));
