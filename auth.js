// ArcGIS OAuth 2.0 sign-in for a browser-only app (authorization code + PKCE, no secret).
import { CLIENT_ID, PORTAL } from './config.js';

const KEY = 'retiring-tool-session';
const renewals = new WeakMap();
let generation = 0;
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function signIn() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(12)));
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(KEY + '-pending', JSON.stringify({ verifier, state }));
  location.assign(`${PORTAL}/sharing/rest/oauth2/authorize?` + new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirectUri(),
    code_challenge: challenge, code_challenge_method: 'S256', state,
  }));
}

export function signOut() {
  generation += 1;
  sessionStorage.removeItem(KEY);
  location.assign(redirectUri());
}

async function tokenRequest(params) {
  const response = await fetch(`${PORTAL}/sharing/rest/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params, f: 'json' }),
  });
  const result = await response.json();
  if (!response.ok || result.error) {
    throw new Error(result.error_description || result.error?.message ||
      (typeof result.error === 'string' ? result.error : `ArcGIS token request failed (HTTP ${response.status})`));
  }
  if (typeof result.access_token !== 'string' || !result.access_token ||
      !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
    throw new Error('ArcGIS did not return a valid access token and expiration.');
  }
  return result;
}

function sessionValues(result, previous = {}) {
  return {
    token: result.access_token,
    username: result.username || previous.username,
    expires: Date.now() + result.expires_in * 1000,
    refreshToken: result.refresh_token || previous.refreshToken,
    refreshExpires: Number.isFinite(result.refresh_token_expires_in)
      ? Date.now() + result.refresh_token_expires_in * 1000 : previous.refreshExpires,
  };
}

/** Renew once for concurrent callers, updating the same session object held by the page. */
export async function accessToken(session) {
  if (!session) throw new Error('Sign in with ArcGIS first.');
  if (session.expires > Date.now() + 60000) return session.token;
  if (renewals.has(session)) return renewals.get(session);
  if (!session.refreshToken || session.refreshExpires <= Date.now()) {
    throw new Error('Your sign-in can no longer be renewed. Sign in again.');
  }
  const started = generation;
  const renewal = (async () => {
    const result = await tokenRequest({ grant_type: 'refresh_token', refresh_token: session.refreshToken });
    if (started !== generation) throw new Error('Signed out while renewing the session.');
    const next = sessionValues(result, session);
    sessionStorage.setItem(KEY, JSON.stringify(next));
    Object.assign(session, next);
    return session.token;
  })();
  renewals.set(session, renewal);
  try {
    return await renewal;
  } finally {
    renewals.delete(session);
  }
}

/** Restore this tab's session, completing an OAuth redirect or renewing an expired access token. */
export async function currentSession() {
  const query = new URLSearchParams(location.search);
  if (query.has('code') || query.has('error')) {
    const pending = JSON.parse(sessionStorage.getItem(KEY + '-pending') || 'null');
    sessionStorage.removeItem(KEY + '-pending');
    history.replaceState(null, '', redirectUri());
    if (query.has('error')) throw new Error('Sign-in failed: ' + (query.get('error_description') || query.get('error')));
    if (!pending || pending.state !== query.get('state')) throw new Error('Sign-in response did not match this browser tab.');
    const result = await tokenRequest({
      grant_type: 'authorization_code', code: query.get('code'),
      redirect_uri: redirectUri(), code_verifier: pending.verifier,
    });
    if (!result.refresh_token) throw new Error('Sign-in failed: ArcGIS did not return a refresh token.');
    const session = sessionValues(result);
    sessionStorage.setItem(KEY, JSON.stringify(session));
    return session;
  }
  const session = JSON.parse(sessionStorage.getItem(KEY) || 'null');
  if (!session) return null;
  await accessToken(session);
  return session;
}
