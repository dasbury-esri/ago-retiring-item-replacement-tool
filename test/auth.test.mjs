import test from 'node:test';
import assert from 'node:assert/strict';
import { accessToken, currentSession, signOut } from '../auth.js';
import { itemBytes, itemData, itemInfo, jsonResources, searchItems, serviceInfo, updateItemData } from '../arcgis.js';

const KEY = 'retiring-tool-session';

function browser(t) {
  const storage = new Map();
  const redirects = [];
  const location = { origin: 'https://example.com', pathname: '/tool/', search: '', assign: (url) => redirects.push(url) };
  for (const [name, value] of Object.entries({
    location,
    history: { replaceState: () => { location.search = ''; } },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  return { storage, redirects, location, advance: (ms) => { now += ms; } };
}

const expiring = () => ({
  token: 'old-access', username: 'test-user', expires: Date.now() + 60000,
  refreshToken: 'test-refresh', refreshExpires: Date.now() + 86400000,
});
const renewed = () => Response.json({ access_token: 'new-access', expires_in: 1800 });

test('OAuth callback retains refresh credentials and validates state before exchanging a code', async (t) => {
  const { storage, location } = browser(t);
  storage.set(KEY + '-pending', JSON.stringify({ state: 'expected', verifier: 'test-verifier' }));
  location.search = '?code=test-code&state=wrong';
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.method, 'POST');
    assert.equal(init.body.get('grant_type'), 'authorization_code');
    assert.equal(init.body.get('code_verifier'), 'test-verifier');
    return Response.json({
      access_token: 'first-access', username: 'test-user', expires_in: 1800,
      refresh_token: 'first-refresh', refresh_token_expires_in: 1209600,
    });
  });
  await assert.rejects(currentSession(), /did not match/);
  assert.equal(fetch.mock.callCount(), 0);

  storage.set(KEY + '-pending', JSON.stringify({ state: 'expected', verifier: 'test-verifier' }));
  location.search = '?code=test-code&state=expected';
  const session = await currentSession();
  assert.equal(session.refreshToken, 'first-refresh');
  assert.equal(session.refreshExpires, Date.now() + 1209600000);
  assert.deepEqual(JSON.parse(storage.get(KEY)), session);
  assert.equal(location.search, '');
});

test('concurrent callers share one renewal and retain the same session object', async (t) => {
  const { storage, redirects } = browser(t);
  const session = expiring();
  let finish;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://www.arcgis.com/sharing/rest/oauth2/token');
    assert.equal(init.body.get('grant_type'), 'refresh_token');
    assert.equal(init.body.get('refresh_token'), 'test-refresh');
    assert.equal(init.body.has('client_secret'), false);
    return new Promise((resolve) => { finish = resolve; });
  });
  const calls = [accessToken(session), accessToken(session), accessToken(session)];
  assert.equal(fetch.mock.callCount(), 1);
  finish(renewed());
  assert.deepEqual(await Promise.all(calls), ['new-access', 'new-access', 'new-access']);
  assert.equal(session.token, 'new-access');
  assert.equal(session.expires, Date.now() + 1800000);
  assert.equal(session.refreshToken, 'test-refresh', 'ordinary refresh responses omit the refresh token');
  assert.deepEqual(JSON.parse(storage.get(KEY)), session);
  assert.deepEqual(redirects, []);
  await accessToken(session);
  assert.equal(fetch.mock.callCount(), 1, 'a valid token is reused');
});

test('restoring an expired access token renews the tab session without navigation', async (t) => {
  const { storage, redirects, advance } = browser(t);
  storage.set(KEY, JSON.stringify(expiring()));
  advance(120000);
  t.mock.method(globalThis, 'fetch', async () => renewed());
  const session = await currentSession();
  assert.equal(session.token, 'new-access');
  assert.deepEqual(redirects, []);
});

test('reads revalidate the HTTP cache and use renewed tokens across pagination, data, resources and writes', async (t) => {
  const { advance } = browser(t);
  const session = expiring();
  let renewals = 0;
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    const url = new URL(address);
    if (url.pathname.endsWith('/oauth2/token')) {
      renewals += 1;
      return Response.json({ access_token: `access-${renewals}`, expires_in: 1800 });
    }
    const params = init?.body || url.searchParams;
    assert.equal(params.get('token'), `access-${renewals}`);
    assert.equal(params.has('session'), false);
    assert.equal(params.has('refresh_token'), false);
    assert.equal(init?.cache, init?.method === 'POST' ? undefined : 'no-cache',
      'reads must validate cached responses; writes retain their existing request options');
    seen.push(url.pathname);
    if (url.pathname.endsWith('/search')) {
      return Response.json({ total: 2, results: [{ id: params.get('start') }], nextStart: params.get('start') === '1' ? 2 : -1 });
    }
    if (url.pathname.endsWith('/resources')) {
      return Response.json({ resources: [{ resource: 'draft.json', size: 10 }], nextStart: -1 });
    }
    return Response.json({ success: true });
  });
  const pages = searchItems('type:"Web Map"', session);
  assert.equal((await pages.next()).value.id, '1');
  advance(1800000);
  assert.equal((await pages.next()).value.id, '2');
  assert.equal((await pages.next()).done, true);
  assert.equal(renewals, 2, 'pagination uses the updated session, not a captured token');

  for (const read of [
    () => itemInfo('test-item', session),
    () => itemData('test-item', session),
    () => itemBytes('test-item', session),
    () => jsonResources('test-item', session),
    () => updateItemData({ id: 'test-item', owner: 'test-user' }, '{}', session),
  ]) {
    advance(1800000);
    await read();
  }
  assert.equal(renewals, 7);
  assert.ok(seen.some((path) => path.endsWith('/resources/draft.json')));
  assert.ok(seen.some((path) => path.endsWith('/update')));
});

test('failed renewal blocks a write, preserves the session, and allows a later retry', async (t) => {
  const { storage, redirects } = browser(t);
  const session = expiring();
  const before = JSON.stringify(session);
  storage.set(KEY, before);
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError('Network unavailable');
    if (attempts === 2) return Response.json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, { status: 400 });
    if (attempts === 3) return Response.json({ access_token: 'bad-expiration', expires_in: 'invalid' });
    return renewed();
  });
  const write = () => updateItemData({ id: 'test-item', owner: 'test-user' }, '{}', session);
  await assert.rejects(write(), /Network unavailable/);
  await assert.rejects(write(), /Refresh token revoked/);
  await assert.rejects(write(), /valid access token/);
  assert.equal(fetch.mock.callCount(), 3, 'no item update was sent');
  assert.equal(JSON.stringify(session), before);
  assert.equal(storage.get(KEY), before);
  assert.deepEqual(redirects, []);
  assert.equal(await accessToken(session), 'new-access');
});

test('unrenewable old sessions fail explicitly and sign-out prevents an in-flight renewal restoring storage', async (t) => {
  const { storage } = browser(t);
  let finish;
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Promise((resolve) => { finish = resolve; }));
  await assert.rejects(accessToken({ token: 'legacy-access', expires: 0 }), /Sign in again/);
  await assert.rejects(accessToken({ ...expiring(), refreshExpires: Date.now() }), /Sign in again/);
  assert.equal(fetch.mock.callCount(), 0);
  const session = expiring();
  storage.set(KEY, JSON.stringify(session));
  const pending = accessToken(session);
  signOut();
  finish(renewed());
  await assert.rejects(pending, /Signed out/);
  assert.equal(storage.has(KEY), false);
  assert.equal(session.token, 'old-access');
});

test('service fallback renews only for ArcGIS hosts and keeps refresh credentials out of service requests', async (t) => {
  browser(t);
  const session = expiring();
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (address) => {
    const url = new URL(address);
    seen.push(url);
    if (url.pathname.endsWith('/oauth2/token')) return renewed();
    if (!url.searchParams.has('token')) return Response.json({ error: { code: 499, message: 'Token required' } });
    assert.equal(url.hostname, 'services.arcgis.com');
    assert.equal(url.searchParams.get('token'), 'new-access');
    assert.equal(url.searchParams.has('session'), false);
    assert.equal(url.searchParams.has('refresh_token'), false);
    return Response.json({ name: 'Private layer' });
  });
  assert.equal((await serviceInfo('https://services.arcgis.com/test/FeatureServer/0', session)).name, 'Private layer');
  await assert.rejects(serviceInfo('https://example.com/test/FeatureServer/0', session), /Token required/);
  assert.equal(seen.filter((url) => url.hostname === 'example.com').length, 1);
  assert.equal(seen.at(-1).searchParams.has('token'), false);
});
