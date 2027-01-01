/* Durable sign-in storage.
 *
 * Android: RIVLSessionStorage Kotlin plugin backed by app-private
 * SharedPreferences (survives WebView storage eviction and app updates;
 * removed on uninstall / clear-data, as expected).
 * Web / iOS fallback (until a native iOS bridge is added): localStorage.
 *
 * The token is mirrored to localStorage as a second copy so an older
 * bundle or a missing native plugin can still restore the session, and
 * any existing localStorage token is migrated into native storage on
 * first load. Identity (email/username only, never the password) is
 * kept after logout/expiry so the login form can be prefilled.
 */
export const SESSION_TOKEN_KEY = 'rivl_token';
export const SESSION_IDENTITY_KEY = 'rivl_identity';

const clean = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || '';
};

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Native session storage timed out.')), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout])
    .finally(() => clearTimeout(timer));
}

/* native: Capacitor plugin with Preferences-shaped get/set/remove.
 * local: localStorage-shaped getItem/setItem/removeItem (may be null). */
export function createSessionStorage({ native = null, local = null, timeoutMs = 3000 } = {}) {
  let nativePlugin = native;

  const localGet = (key) => {
    try { return clean(local?.getItem(key)); } catch { return ''; }
  };
  const localSet = (key, value) => {
    try {
      if (value) local?.setItem(key, value);
      else local?.removeItem(key);
    } catch { /* Storage may be unavailable/full; native copy still counts. */ }
  };
  const nativeGet = async (key) => {
    if (!nativePlugin?.get) return '';
    const result = await withTimeout(nativePlugin.get({ key }), timeoutMs);
    return clean(result?.value);
  };
  const nativeSet = async (key, value) => {
    if (!nativePlugin) return false;
    try {
      if (value) await withTimeout(nativePlugin.set({ key, value }), timeoutMs);
      else if (nativePlugin.remove) await withTimeout(nativePlugin.remove({ key }), timeoutMs);
      return true;
    } catch { return false; }
  };

  return {
    setNativePlugin(plugin) { nativePlugin = plugin || null; },
    get hasNative() { return !!nativePlugin; },

    /* Restore token + identity. Native wins; a local-only token (from
     * before this bridge existed) is migrated into native storage. */
    async load() {
      let token = '';
      let identity = '';
      try { token = await nativeGet(SESSION_TOKEN_KEY); } catch { token = ''; }
      try { identity = await nativeGet(SESSION_IDENTITY_KEY); } catch { identity = ''; }
      const localToken = localGet(SESSION_TOKEN_KEY);
      const localIdentity = localGet(SESSION_IDENTITY_KEY);
      if (!token && localToken) {
        token = localToken;
        await nativeSet(SESSION_TOKEN_KEY, token);
      }
      if (!identity && localIdentity) {
        identity = localIdentity;
        await nativeSet(SESSION_IDENTITY_KEY, identity);
      }
      if (token) localSet(SESSION_TOKEN_KEY, token);
      if (identity) localSet(SESSION_IDENTITY_KEY, identity);
      return { token, identity };
    },

    async save({ token = '', identity = '' } = {}) {
      const cleanToken = clean(token);
      const cleanIdentity = clean(identity);
      if (cleanToken) localSet(SESSION_TOKEN_KEY, cleanToken);
      if (cleanIdentity) localSet(SESSION_IDENTITY_KEY, cleanIdentity);
      if (cleanToken) await nativeSet(SESSION_TOKEN_KEY, cleanToken);
      if (cleanIdentity) await nativeSet(SESSION_IDENTITY_KEY, cleanIdentity);
      return { token: cleanToken, identity: cleanIdentity };
    },

    async saveIdentity(identity) {
      const cleanIdentity = clean(identity);
      if (!cleanIdentity) return '';
      localSet(SESSION_IDENTITY_KEY, cleanIdentity);
      await nativeSet(SESSION_IDENTITY_KEY, cleanIdentity);
      return cleanIdentity;
    },

    /* Clear the token everywhere. Identity is kept by default so the
     * login form stays prefilled after logout or session expiry. */
    async clearSession({ keepIdentity = true } = {}) {
      localSet(SESSION_TOKEN_KEY, '');
      await nativeSet(SESSION_TOKEN_KEY, '');
      if (!keepIdentity) {
        localSet(SESSION_IDENTITY_KEY, '');
        await nativeSet(SESSION_IDENTITY_KEY, '');
      }
    }
  };
}

/* Resolve the Android Kotlin bridge when running natively. Returns null
 * on web/iOS or if the plugin is absent (older APK) — callers then use
 * the localStorage fallback instead of failing. */
export async function resolveNativeSessionPlugin(importer) {
  try {
    const load = importer || (() => import('@capacitor/core'));
    const { Capacitor, registerPlugin } = await load();
    if (!Capacitor?.isNativePlatform?.()) return null;
    if (Capacitor.getPlatform?.() !== 'android') return null;
    return registerPlugin('RIVLSessionStorage');
  } catch {
    return null;
  }
}

/* Only a genuine 401 means the stored session is dead. Network errors,
 * timeouts and 5xx must never destroy a saved sign-in. */
export function isSessionExpiredError(error) {
  return Number(error?.status) === 401;
}

export function bootFailureAction(error) {
  return isSessionExpiredError(error) ? 'expired' : 'retry';
}
