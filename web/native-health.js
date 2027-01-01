/* Native health bridge. This module is harmless in a normal browser/PWA.
 *
 * Android (Health Connect):
 *   - Permissions for steps / distance / exercise sessions are requested in
 *     one Health Connect screen through RIVL's own Kotlin bridge
 *     (native/android/RIVLHealthConnectPlugin.kt + MainActivity.kt), using
 *     the official PermissionController contract. This deliberately avoids
 *     @capacitor/health-fitness 1.0.5's requestHealthPermissions() on
 *     Android: that call failed on a Galaxy A55 with "There was an error
 *     requesting the variable permissions", and the plugin exposes no
 *     availability or granted-permission check to diagnose it with.
 *   - Daily steps and workouts/distance are read by the Kotlin bridge
 *     (aggregateGroupByPeriod for steps, exercise sessions + distance for
 *     workouts). Steps used to go through the plugin's getData(): its
 *     query shape matches the 1.0.5 README, but the result-block shape is
 *     undocumented (produced by the bundled ionhealthfitness-android
 *     library), so a shape mismatch silently parsed as "no activities"
 *     while Health Connect showed RIVL allowed. The plugin path remains
 *     only as a fallback for older APKs without bridge.readSteps(), and
 *     the plugin's getWorkoutData() is iOS-only in 1.0.5 anyway.
 *   - If the Kotlin bridge is missing (older APK), connect() falls back to
 *     the plugin request below so the button still does something real.
 *
 * iOS (Apple Health):
 *   - Permissions and reads go through @capacitor/health-fitness, whose
 *     workout query is iOS-only. Request/read shapes follow the installed
 *     1.0.5 type definitions: every descriptor is a JSON-encoded string.
 *
 * Nothing here claims a wearable (CMF Watch, Garmin, ...) works: RIVL only
 * reads whatever the phone's Health Connect / Apple Health already holds,
 * and only after the user grants permission. This path still needs a
 * physical-device test before it can be called verified.
 */
const DAY = 24 * 60 * 60 * 1000;
let CapacitorAPI = null;
try { CapacitorAPI = (await import('@capacitor/core')).Capacitor; window.Capacitor = CapacitorAPI; } catch { /* Plain browser/PWA: native plugins are unavailable. */ }
const iso = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
const tryJson = (value) => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
};
const first = (object, keys) => {
  for (const key of keys) if (object?.[key] !== undefined && object[key] !== null && object[key] !== '') return object[key];
  return undefined;
};
const toDate = (value) => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value === 'number') {
    const millis = value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
    const d = new Date(millis);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
};
const safeNum = (value) => {
  if (typeof value === 'object' && value) value = first(value, ['value','Value','quantity','Quantity','amount','Amount']);
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
export function sportFrom(value='') {
  const numericSports = {13:'cycling',28:'krav_maga',37:'running',41:'football',46:'swimming',48:'tennis',50:'gym',52:'walking'};
  if (Number.isInteger(Number(value)) && numericSports[Number(value)]) return numericSports[Number(value)];
  const s = String(value).toLowerCase();
  if (s.includes('run')) return 'running';
  if (s.includes('walk') || s.includes('hike')) return 'walking';
  if (s.includes('cycle') || s.includes('bike')) return 'cycling';
  if (s.includes('swim')) return 'swimming';
  if (s.includes('soccer') || s.includes('football')) return 'football';
  if (s.includes('tennis')) return 'tennis';
  if (s.includes('strength') || s.includes('weight') || s.includes('traditional')) return 'gym';
  if (s.includes('martial') || s.includes('kickbox') || s.includes('boxing')) return 'krav_maga';
  return 'other';
}
export const SPORT_LABELS = { running:'Running', walking:'Walking', cycling:'Cycling', swimming:'Swimming', football:'Football', tennis:'Tennis', gym:'Gym', krav_maga:'Krav Maga', bodyweight:'Bodyweight', other:'Workout' };
function stableId(prefix, value) {
  const str = String(value || '').trim();
  return `${prefix}:${str || 'unknown'}`.slice(0, 180);
}
export function workoutItems(result) {
  let data = tryJson(result?.results ?? result);
  if (data && !Array.isArray(data) && typeof data === 'object') {
    data = first(data, ['Workouts','workouts','Results','results','Data','data','Records','records']) ?? data;
    data = tryJson(data);
  }
  if (!Array.isArray(data)) return [];
  return data.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const start = toDate(first(item, ['StartDate','startDate','start_date','start_time','startTime','start']));
    const end = toDate(first(item, ['EndDate','endDate','end_date','end_time','endTime','end']));
    if (!start || !end || end <= start) return null;
    const duration = Math.max(1, Math.round((end - start) / 60000));
    const type = first(item, ['ActivityType','activityType','WorkoutActivityType','workoutActivityType','WorkoutType','workoutType','type','name']) ?? 'other';
    const sport = sportFrom(type);
    const distanceRaw = first(item, ['TotalDistance','totalDistance','distance','Distance','distanceMeters','distance_m']);
    const rawDistance = safeNum(distanceRaw);
    const unit = String(first(item, ['DistanceUnit','distanceUnit','unit']) ?? first(distanceRaw, ['Unit','unit']) ?? 'm').toLowerCase();
    const distanceKm = rawDistance && (unit === 'km' || unit.includes('kilometer')) ? rawDistance : rawDistance ? rawDistance / 1000 : null;
    const externalId = first(item, ['UUID','uuid','Id','id','identifier','WorkoutUUID','workoutUUID']);
    const signature = `${start.toISOString()}|${end.toISOString()}|${type}|${rawDistance ?? ''}`;
    return {
      source_id: stableId('workout', externalId || signature), sport,
      metric: distanceKm && distanceKm > 0 ? 'distance_km' : 'sessions',
      value: distanceKm && distanceKm > 0 ? distanceKm : 1,
      title: `${SPORT_LABELS[sport] || 'Workout'} · Apple Health`,
      duration_min: duration, started_at: iso(start)
    };
  }).filter(Boolean);
}
export function pointsFromQuery(result) {
  let data = tryJson(result?.results ?? result);
  if (data && !Array.isArray(data) && typeof data === 'object') {
    data = first(data, ['Data','data','Results','results','Records','records','Buckets','buckets']) ?? data;
    data = tryJson(data);
  }
  const found = [];
  const visit = (value, depth=0) => {
    if (depth > 7 || value == null) return;
    if (Array.isArray(value)) { value.forEach(v => visit(v, depth+1)); return; }
    if (typeof value !== 'object') return;
    const rawDate = first(value, ['Date','date','Day','day','StartDate','startDate','startTime','start_time','Time','time','timestamp','bucketStart','BucketStart']);
    const rawValue = first(value, ['Value','value','Total','total','Sum','sum','Count','count','Steps','steps','stepCount','StepCount','Quantity','quantity','Amount','amount']);
    const date = toDate(rawDate), number = safeNum(rawValue);
    if (date && number !== null && number > 0) found.push({date, value:number, unit:String(first(value,['Unit','unit'])||'')});
    for (const child of Object.values(value)) {
      if (child && (Array.isArray(child) || typeof child === 'object')) visit(child, depth+1);
    }
  };
  visit(data);
  const unique = new Map();
  for (const point of found) unique.set(`${point.date.toISOString().slice(0,10)}|${point.value}`, point);
  return [...unique.values()];
}
/* One steps activity per LOCAL day. Health Connect/HealthKit day buckets
 * start at local midnight (e.g. 22:00Z the previous UTC day in Israel);
 * truncating to UTC midnight shifted every step day one day back, so
 * today's steps never showed as today. If a query returns several
 * buckets for a day, keep the largest total rather than summing
 * overlapping buckets. */
const localDayKey = (date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
export function stepActivities(result, sourceLabel) {
  const byDay = new Map();
  for (const point of pointsFromQuery(result)) {
    const day = localDayKey(point.date);
    const midnight = new Date(point.date); midnight.setHours(0,0,0,0);
    const value = Math.round(point.value);
    if (value > 0 && value > (byDay.get(day)?.value || 0)) {
      byDay.set(day, { source_id: stableId('steps', day), sport:'walking', metric:'steps', value,
        title:`Daily steps · ${sourceLabel}`, duration_min:0, started_at:iso(midnight) });
    }
  }
  return [...byDay.values()].sort((a,b) => a.started_at.localeCompare(b.started_at));
}
/* Kotlin bridge readSteps() shape: { days: [{date:'YYYY-MM-DD' (local),
 * steps:n, started_at:ISO instant of local midnight}], checkedDays:n }.
 * Zero-step days are returned by the bridge so "checked, none found" is
 * distinguishable from "read failed"; only positive days become
 * activities. Returns null when the shape is not the bridge shape, so
 * callers can fall back instead of treating garbage as an empty result. */
export function bridgeStepActivities(result, sourceLabel='Health Connect') {
  if (!result || !Array.isArray(result.days)) return null;
  const byDay = new Map();
  for (const row of result.days) {
    const day = String(row?.date || '');
    const value = Math.round(Number(row?.steps));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(value) || value <= 0) continue;
    const started = toDate(row?.started_at) || new Date(`${day}T00:00:00`);
    if (!started) continue;
    if (value > (byDay.get(day)?.value || 0)) {
      byDay.set(day, { source_id: stableId('steps', day), sport:'walking', metric:'steps', value,
        title:`Daily steps · ${sourceLabel}`, duration_min:0, started_at:iso(started) });
    }
  }
  return [...byDay.values()].sort((a,b) => a.started_at.localeCompare(b.started_at));
}
export function summarizeActivities(activities) {
  const rows = activities || [];
  const stepRows = rows.filter(a => a?.metric === 'steps');
  return {
    total: rows.length,
    stepDays: stepRows.length,
    stepsTotal: stepRows.reduce((sum, a) => sum + (Number(a.value) || 0), 0),
    workouts: rows.length - stepRows.length
  };
}
/* Honest one-line sync outcome: what was found (by type), what the server
 * did with it, and the none-found / already-up-to-date cases spelled out
 * so a 0-import sync never looks like a silent failure. */
export function healthSyncSummary({ found, checkedDays, imported=0, updated=0, duplicates=0, rejected=0, sourceLabel='Health Connect' }={}) {
  const f = found || { total:0, stepDays:0, stepsTotal:0, workouts:0 };
  const checked = checkedDays ? ` in the last ${checkedDays} days` : '';
  if (!f.total) {
    return `Checked ${sourceLabel}${checked}: no steps or workouts found. ` +
      `If your phone or watch has not written activity to ${sourceLabel} yet, there is nothing to import.`;
  }
  const foundText = `Found ${f.stepDays} step day${f.stepDays===1?'':'s'} (${f.stepsTotal.toLocaleString()} steps) and ${f.workouts} workout${f.workouts===1?'':'s'}${checked}.`;
  if (!imported && !updated && duplicates >= f.total && !rejected) {
    return `${foundText} Already up to date — all ${duplicates} were already in RIVL, nothing new to import.`;
  }
  const parts = [`imported ${imported} new`, `updated ${updated}`, `${duplicates} already up to date`];
  if (rejected) parts.push(`rejected ${rejected}`);
  return `${foundText} ${parts.join(', ')}.`;
}
export function dedupeActivities(activities) {
  const byId = new Map();
  for (const activity of activities || []) {
    if (activity?.source_id) byId.set(activity.source_id, activity);
  }
  return [...byId.values()];
}

/* The exact @capacitor/health-fitness 1.0.5 request shape (see its
 * dist/esm/definitions.d.ts): JSON-encoded descriptor strings, AccessType
 * READ/WRITE/READWRITE, groups covering fitness/health/profile variables.
 * RIVL asks for individual variables only — never a whole group, so no
 * heart-rate, sleep, weight, calorie or profile data is ever requested.
 * workoutVariables is iOS-only; Android never reads it. */
export function healthPermissionRequest(platform) {
  const group = (isActive) => JSON.stringify({ IsActive: !!isActive, AccessType: 'READ' });
  return {
    customPermissions: JSON.stringify(platform === 'android'
      ? [{ Variable: 'STEPS', AccessType: 'READ' }, { Variable: 'DISTANCE', AccessType: 'READ' }]
      : [{ Variable: 'STEPS', AccessType: 'READ' }]),
    allVariables: group(false),
    fitnessVariables: group(false),
    healthVariables: group(false),
    profileVariables: group(false),
    workoutVariables: group(platform === 'ios')
  };
}

/* Native promises must never hang the UI forever. A Health Connect
 * permission result can be lost if Android recreates the activity while
 * the permission screen is open (the in-memory callback in MainActivity
 * dies with the old instance), which left RIVL stuck on "Waiting for the
 * health permission screen" even though Health Connect showed RIVL as
 * allowed. Every native call below is therefore time-boxed, and the
 * permission request additionally polls granted status so a lost callback
 * still completes once the user has granted access. */
export function withTimeout(promise, ms, label='Health Connect') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} did not respond in time. Check Health Connect, then try again.`);
      error.kind = 'timeout';
      error.code = 'HC_TIMEOUT';
      reject(error);
    }, ms);
  });
  return Promise.race([Promise.resolve(promise), timeout])
    .finally(() => clearTimeout(timer));
}
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
/* Poll granted status until every permission is granted. Returns the
 * granted map, or null if the attempts run out. `statusFn`/`sleepFn` are
 * injectable for tests. */
export async function pollGrantedPermissions(statusFn, { attempts=45, intervalMs=2000, sleepFn=sleep }={}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const status = await statusFn();
      const granted = status?.granted;
      if (granted?.steps && granted?.distance && granted?.exercise) return granted;
    } catch { /* Status is advisory while the permission screen is open. */ }
    if (attempt < attempts - 1) await sleepFn(intervalMs);
  }
  return null;
}

/* Turn native/plugin failures into a small set of UI states. The original
 * plugin message is kept in `detail` so a device test can still see it. */
export function classifyHealthError(error) {
  const message = String(error?.message || error || 'Health sync failed.');
  const code = String(error?.code || '');
  const lower = message.toLowerCase();
  let kind = 'error';
  if (code === 'HC_TIMEOUT' || error?.kind === 'timeout') kind = 'timeout';
  else if (code === 'HC_UNAVAILABLE' || lower.includes('health connect is not available') ||
      lower.includes('not available on this device') || lower.includes('requires the installed')) kind = 'unavailable';
  else if (code === 'HC_PERMISSION_DENIED' || lower.includes('permission') && (lower.includes('denied') || lower.includes('not granted') || lower.includes('does not have'))) kind = 'denied';
  else if (lower.includes('error requesting the variable permissions') || code.startsWith('OS-PLUG-HLFT')) kind = 'permission-request';
  else if (lower.includes('privacy')) kind = 'privacy';
  const friendly = {
    unavailable: 'Health Connect is not available on this device. Install or update Health Connect, then try again.',
    denied: 'Health permission was not granted. You can allow steps, distance and workouts in Health Connect, then try again.',
    'permission-request': 'Health Connect could not open the permission request. Check Health Connect is installed and updated, then try again.',
    privacy: 'Health Connect needs RIVL to have a public HTTPS privacy-policy page before it can request access.',
    timeout: 'Health Connect did not respond in time. If you already allowed access there, tap Try again — RIVL will pick it up.',
    error: message
  }[kind];
  const wrapped = new Error(friendly);
  wrapped.kind = kind;
  wrapped.code = code || undefined;
  wrapped.detail = message;
  return wrapped;
}
const isBridgeMissing = (error) => /not implemented|unimplemented|no such plugin|plugin.*not.*found/i.test(String(error?.message || error || ''));

async function plugin() {
  const Capacitor = CapacitorAPI || (await import('@capacitor/core')).Capacitor;
  if (!Capacitor.isNativePlatform()) {
    const error = new Error('Health syncing requires the installed RIVL Android or iPhone app.');
    error.kind = 'unavailable';
    throw error;
  }
  CapacitorAPI = Capacitor; window.Capacitor = Capacitor;
  const { HealthFitness } = await import('@capacitor/health-fitness');
  return { Capacitor, HealthFitness };
}
async function kotlinBridge() {
  const { registerPlugin } = await import('@capacitor/core');
  return registerPlugin('RIVLHealthConnect');
}

/* Android availability + granted permissions, straight from Health
 * Connect via the Kotlin bridge. Returns null when the bridge is absent
 * (older APK) so callers can fall back instead of failing. */
async function androidStatus() {
  try {
    const bridge = await kotlinBridge();
    const status = await withTimeout(bridge.getStatus(), 10000, 'Health Connect status check');
    return {
      platform: 'android',
      available: !!status?.available,
      sdkStatus: status?.sdkStatus || 'unknown',
      granted: {
        steps: !!status?.granted?.steps,
        distance: !!status?.granted?.distance,
        exercise: !!status?.granted?.exercise
      }
    };
  } catch (error) {
    if (isBridgeMissing(error)) return null;
    throw classifyHealthError(error);
  }
}

async function status() {
  let Capacitor;
  try { ({ Capacitor } = await plugin()); }
  catch (error) { return { platform: 'web', available: false, granted: null, kind: 'unavailable', message: error.message }; }
  const platform = Capacitor.getPlatform();
  if (platform !== 'android') return { platform, available: true, granted: null };
  const android = await androidStatus();
  return android || { platform, available: true, granted: null, bridgeMissing: true };
}

async function connect() {
  const { Capacitor, HealthFitness } = await plugin();
  const platform = Capacitor.getPlatform();
  if (platform === 'android') {
    if (!/^https:\/\//i.test(window.RIVL_CONFIG?.PRIVACY_URL || '')) {
      const error = new Error('Health Connect needs RIVL to have a public HTTPS privacy-policy page before it can request access.');
      error.kind = 'privacy';
      throw error;
    }
    const before = await androidStatus();
    if (before && !before.available) {
      const error = new Error('Health Connect is not available on this device. Install or update Health Connect and try again.');
      error.kind = 'unavailable'; error.sdkStatus = before.sdkStatus;
      throw error;
    }
    if (before) {
      // One native Health Connect screen for exactly the three read
      // permissions declared in the manifest.
      let result;
      try {
        const bridge = await kotlinBridge();
        // requestHealthPermissions (not requestPermissions, which is
        // Capacitor's own permission-alias contract on the Plugin base
        // class). Race the native callback against granted-status polling:
        // if Android recreates the activity while the Health Connect
        // screen is open, the callback is lost but the grant is real, and
        // polling completes the flow instead of hanging forever.
        const request = typeof bridge.requestHealthPermissions === 'function'
          ? bridge.requestHealthPermissions()
          : bridge.requestPermissions();
        const settled = Promise.resolve(request).then(
          value => ({ value }),
          error => ({ error })
        );
        const polled = pollGrantedPermissions(() => androidStatus())
          .then(granted => granted ? { value: { granted } } : null);
        const outcome = await withTimeout(
          Promise.race([settled, polled.then(r => r || settled)]),
          95000, 'Health Connect permission screen'
        );
        if (outcome.error) throw outcome.error;
        result = outcome.value;
      } catch (error) {
        if (!isBridgeMissing(error)) throw classifyHealthError(error);
        result = null;
      }
      if (result) {
        const granted = {
          steps: !!result.granted?.steps,
          distance: !!result.granted?.distance,
          exercise: !!result.granted?.exercise
        };
        const missing = Object.entries(granted).filter(([, ok]) => !ok).map(([name]) => name);
        if (missing.length === 3) {
          const error = new Error('Health permission was not granted in Health Connect.');
          error.kind = 'denied'; error.granted = granted; error.missing = missing;
          throw error;
        }
        return { platform, granted, missing, partial: missing.length > 0 };
      }
    }
    // Older APK without the Kotlin bridge: plugin request, then the legacy
    // exercise-only launcher if it exists.
    try {
      await withTimeout(HealthFitness.requestHealthPermissions(healthPermissionRequest(platform)), 95000, 'Health Connect permission screen');
    } catch (error) { throw classifyHealthError(error); }
    return { platform, granted: null, missing: [], partial: false, legacy: true };
  }
  try {
    await withTimeout(HealthFitness.requestHealthPermissions(healthPermissionRequest(platform)), 95000, 'Apple Health permission screen');
  } catch (error) { throw classifyHealthError(error); }
  return { platform, granted: null, missing: [], partial: false };
}

async function readRecent() {
  const { Capacitor, HealthFitness } = await plugin();
  const platform = Capacitor.getPlatform();
  const start = new Date(Date.now() - 30 * DAY);
  const end = new Date(Date.now() + DAY);
  const querySteps = () => withTimeout(HealthFitness.getData({ parameters: JSON.stringify({
    Variable: 'STEPS', StartDate: iso(start), EndDate: iso(end), TimeUnit: 'DAY',
    OperationType: 'SUM', TimeUnitLength: 1, AdvancedQueryReturnType: 'ALL_DATA', AdvancedQueryResultType: 'RAW_DATA'
  }) }), 30000, 'Health steps read');

  if (platform === 'ios') {
    const warnings = [];
    let activities = [];
    try {
      const result = await withTimeout(HealthFitness.getWorkoutData({ parameters: JSON.stringify({ WorkoutTypeVariables: [], StartDate: iso(start), EndDate: iso(end) }) }), 30000, 'Apple Health workout read');
      activities = workoutItems(result);
    } catch (error) { warnings.push(classifyHealthError(error).message); }
    try {
      activities.push(...stepActivities(await querySteps(), 'Apple Health'));
    } catch (error) { warnings.push(classifyHealthError(error).message); }
    if (!activities.length && warnings.length) throw classifyHealthError(new Error(warnings[0]));
    const deduped = dedupeActivities(activities);
    return { source: 'healthkit', activities: deduped, warnings,
      diagnostics: { checkedDays: 31, ...summarizeActivities(deduped) } };
  }

  const android = await androidStatus();
  if (android && !android.available) {
    const error = new Error('Health Connect is not available on this device. Install or update Health Connect and try again.');
    error.kind = 'unavailable'; error.sdkStatus = android.sdkStatus;
    throw error;
  }
  const granted = android?.granted || null;
  if (granted && !granted.steps && !granted.exercise) {
    const error = new Error('RIVL does not have permission to read steps or workouts from Health Connect.');
    error.kind = 'denied'; error.granted = granted;
    throw error;
  }
  const warnings = [];
  const readErrors = [];
  const activities = [];
  let checkedDays = 31;
  if (!granted || granted.exercise) {
    try {
      const bridge = await kotlinBridge();
      const sessionResult = await withTimeout(bridge.readWorkouts({ days: 30 }), 30000, 'Health Connect workout read');
      if (Array.isArray(sessionResult?.activities)) activities.push(...sessionResult.activities);
      else readErrors.push('Health Connect workout read returned an unexpected result.');
    } catch (error) {
      if (isBridgeMissing(error)) {
        warnings.push('Workout import is not available in this build yet; steps can still sync.');
      } else {
        const message = classifyHealthError(error).message;
        warnings.push(message); readErrors.push(message);
      }
    }
  } else {
    warnings.push('Workout permission is off in Health Connect, so only steps were read.');
  }
  if (!granted || granted.steps) {
    // Bridge first: known shape, local-day buckets, checked-day count.
    // The plugin getData() path is only a fallback for older APKs whose
    // bridge has no readSteps (or returns an unrecognised shape); a
    // successful bridge read of all-zero days is authoritative and must
    // not be masked by falling back.
    let stepsRead = false;
    try {
      const bridge = await kotlinBridge();
      if (typeof bridge.readSteps === 'function') {
        const stepResult = await withTimeout(bridge.readSteps({ days: 31 }), 30000, 'Health Connect steps read');
        const rows = bridgeStepActivities(stepResult, 'Health Connect');
        if (rows) {
          activities.push(...rows);
          if (Number(stepResult.checkedDays) > 0) checkedDays = Number(stepResult.checkedDays);
          stepsRead = true;
        }
      }
    } catch (error) {
      if (!isBridgeMissing(error)) {
        const message = classifyHealthError(error).message;
        warnings.push(message); readErrors.push(message);
      }
    }
    if (!stepsRead && !readErrors.length) {
      try {
        activities.push(...stepActivities(await querySteps(), 'Health Connect'));
      } catch (error) {
        const message = classifyHealthError(error).message;
        warnings.push(message); readErrors.push(message);
      }
    }
  } else {
    warnings.push('Steps permission is off in Health Connect, so only workouts were read.');
  }
  if (!activities.length && readErrors.length) {
    // A read actually failed (as opposed to a permission being off):
    // surface it as an error with retry, not as a successful empty sync.
    // This also covers the legacy no-bridge case, which previously
    // reported "Synced. No supported recent activities were found."
    const error = new Error(readErrors[0]);
    error.kind = 'error'; error.warnings = warnings;
    throw error;
  }
  const deduped = dedupeActivities(activities);
  return { source: 'health_connect', activities: deduped, warnings, granted,
    diagnostics: { checkedDays, ...summarizeActivities(deduped) } };
}

async function disconnect() {
  const { Capacitor, HealthFitness } = await plugin();
  if (Capacitor.getPlatform() === 'android') {
    try { await withTimeout(HealthFitness.disconnectFromHealthConnect(), 15000, 'Health Connect disconnect'); }
    catch (error) { throw classifyHealthError(error); }
    return { permissionRevoked: true };
  }
  return { permissionRevoked: false };
}

async function openHealthConnect() {
  const { Capacitor, HealthFitness } = await plugin();
  if (Capacitor.getPlatform() !== 'android') {
    const error = new Error('Health Connect settings are only available in the Android app.');
    error.kind = 'unavailable';
    throw error;
  }
  try { await withTimeout(HealthFitness.openHealthConnect(), 15000, 'Opening Health Connect'); }
  catch (error) { throw classifyHealthError(error); }
  return { opened: true };
}

window.RIVLHealth = { connect, readRecent, disconnect, status, openHealthConnect, healthSyncSummary };
