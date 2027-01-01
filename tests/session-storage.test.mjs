import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionStorage, resolveNativeSessionPlugin,
  bootFailureAction, isSessionExpiredError,
  SESSION_TOKEN_KEY, SESSION_IDENTITY_KEY
} from '../web/session-storage.js';

function fakeLocal(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}
function fakeNative(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get: async ({ key }) => ({ value: map.has(key) ? map.get(key) : null }),
    set: async ({ key, value }) => { map.set(key, value); },
    remove: async ({ key }) => { map.delete(key); }
  };
}

test('save writes token and identity to native and local mirror', async () => {
  const local = fakeLocal(); const native = fakeNative();
  const store = createSessionStorage({ native, local });
  await store.save({ token: 'tok-1', identity: 'judah@example.com' });
  assert.equal(native.map.get(SESSION_TOKEN_KEY), 'tok-1');
  assert.equal(native.map.get(SESSION_IDENTITY_KEY), 'judah@example.com');
  assert.equal(local.map.get(SESSION_TOKEN_KEY), 'tok-1');
  const loaded = await createSessionStorage({ native, local: fakeLocal() }).load();
  assert.deepEqual(loaded, { token: 'tok-1', identity: 'judah@example.com' });
});

test('existing localStorage token migrates into native storage on load', async () => {
  const local = fakeLocal({ [SESSION_TOKEN_KEY]: 'legacy-tok', [SESSION_IDENTITY_KEY]: 'athlete' });
  const native = fakeNative();
  const loaded = await createSessionStorage({ native, local }).load();
  assert.equal(loaded.token, 'legacy-tok');
  assert.equal(loaded.identity, 'athlete');
  assert.equal(native.map.get(SESSION_TOKEN_KEY), 'legacy-tok');
  assert.equal(native.map.get(SESSION_IDENTITY_KEY), 'athlete');
});

test('native token wins over a stale local mirror', async () => {
  const local = fakeLocal({ [SESSION_TOKEN_KEY]: 'stale' });
  const native = fakeNative({ [SESSION_TOKEN_KEY]: 'fresh' });
  const loaded = await createSessionStorage({ native, local }).load();
  assert.equal(loaded.token, 'fresh');
  assert.equal(local.map.get(SESSION_TOKEN_KEY), 'fresh');
});

test('native failure falls back to localStorage instead of losing the session', async () => {
  const local = fakeLocal({ [SESSION_TOKEN_KEY]: 'local-tok' });
  const broken = {
    get: async () => { throw new Error('plugin missing'); },
    set: async () => { throw new Error('plugin missing'); },
    remove: async () => { throw new Error('plugin missing'); }
  };
  const store = createSessionStorage({ native: broken, local });
  assert.equal((await store.load()).token, 'local-tok');
  await store.save({ token: 'local-tok-2', identity: 'a@b.c' });
  assert.equal(local.map.get(SESSION_TOKEN_KEY), 'local-tok-2');
});

test('clearSession removes token everywhere but keeps identity for prefill', async () => {
  const local = fakeLocal(); const native = fakeNative();
  const store = createSessionStorage({ native, local });
  await store.save({ token: 'tok', identity: 'judah@example.com' });
  await store.clearSession();
  assert.equal(native.map.has(SESSION_TOKEN_KEY), false);
  assert.equal(local.map.has(SESSION_TOKEN_KEY), false);
  assert.equal(native.map.get(SESSION_IDENTITY_KEY), 'judah@example.com');
  assert.equal(local.map.get(SESSION_IDENTITY_KEY), 'judah@example.com');
  await store.clearSession({ keepIdentity: false });
  assert.equal(native.map.has(SESSION_IDENTITY_KEY), false);
  assert.equal(local.map.has(SESSION_IDENTITY_KEY), false);
});

test('web fallback works with no native plugin at all', async () => {
  const local = fakeLocal();
  const store = createSessionStorage({ local });
  await store.save({ token: 'web-tok', identity: 'webuser' });
  assert.deepEqual(await store.load(), { token: 'web-tok', identity: 'webuser' });
});

test('only a genuine 401 expires a stored session; transient failures retry', () => {
  assert.equal(isSessionExpiredError(Object.assign(new Error('x'), { status: 401 })), true);
  assert.equal(bootFailureAction(Object.assign(new Error('x'), { status: 401 })), 'expired');
  for (const err of [
    new Error('network down'),
    Object.assign(new Error('slow'), { transient: true }),
    Object.assign(new Error('oops'), { status: 500 }),
    Object.assign(new Error('oops'), { status: 503 }),
    null, undefined
  ]) {
    assert.equal(bootFailureAction(err), 'retry');
  }
});

test('native plugin resolves only on Android native platform', async () => {
  const plugin = { get: async () => ({ value: null }) };
  const android = async () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
    registerPlugin: (name) => { assert.equal(name, 'RIVLSessionStorage'); return plugin; }
  });
  assert.equal(await resolveNativeSessionPlugin(android), plugin);
  const ios = async () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
    registerPlugin: () => plugin
  });
  assert.equal(await resolveNativeSessionPlugin(ios), null);
  const web = async () => ({
    Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
    registerPlugin: () => plugin
  });
  assert.equal(await resolveNativeSessionPlugin(web), null);
  assert.equal(await resolveNativeSessionPlugin(async () => { throw new Error('no capacitor'); }), null);
});
