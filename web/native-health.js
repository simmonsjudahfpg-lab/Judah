/* Native health bridge. This module is harmless in a normal browser/PWA. */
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
      title: `${sport === 'other' ? 'Workout' : sport[0].toUpperCase()+sport.slice(1)} · Apple Health`,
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
    const rawDate = first(value, ['Date','date','StartDate','startDate','startTime','start_time','Time','time','timestamp']);
    const rawValue = first(value, ['Value','value','Total','total','Sum','sum','Count','count','Quantity','quantity']);
    const date = toDate(rawDate), number = safeNum(rawValue);
    if (date && number !== null && number > 0) found.push({date, value:number, unit:String(first(value,['Unit','unit'])||'')});
    for (const [key, child] of Object.entries(value)) {
      if (child && (Array.isArray(child) || typeof child === 'object')) visit(child, depth+1);
    }
  };
  visit(data);
  const unique = new Map();
  for (const point of found) unique.set(`${point.date.toISOString().slice(0,10)}|${point.value}`, point);
  return [...unique.values()];
}

async function plugin() {
  const Capacitor = CapacitorAPI || (await import('@capacitor/core')).Capacitor;
  if (!Capacitor.isNativePlatform()) throw new Error('Health syncing requires the installed RIVL Android or iPhone app.');
  CapacitorAPI = Capacitor; window.Capacitor = Capacitor;
  const { HealthFitness } = await import('@capacitor/health-fitness');
  return { Capacitor, HealthFitness };
}

async function connect() {
  const { Capacitor, HealthFitness } = await plugin();
  if (Capacitor.getPlatform() === 'android' && !/^https:\/\//i.test(window.RIVL_CONFIG?.PRIVACY_URL || '')) {
    throw new Error('Health Connect needs RIVL to have a public HTTPS privacy-policy page before it can request access.');
  }
  const platform = Capacitor.getPlatform();
  await HealthFitness.requestHealthPermissions({
    customPermissions: JSON.stringify(platform === 'android' ? [
      { Variable: 'STEPS', AccessType: 'READ' },
      { Variable: 'DISTANCE', AccessType: 'READ' }
    ] : [
      { Variable: 'STEPS', AccessType: 'READ' }
    ]),
    allVariables: JSON.stringify({ IsActive: false, AccessType: 'READ' }),
    fitnessVariables: JSON.stringify({ IsActive: false, AccessType: 'READ' }),
    healthVariables: JSON.stringify({ IsActive: false, AccessType: 'READ' }),
    profileVariables: JSON.stringify({ IsActive: false, AccessType: 'READ' }),
    workoutVariables: JSON.stringify({ IsActive: platform === 'ios', AccessType: 'READ' })
  });
  if (platform === 'android') {
    const { registerPlugin } = await import('@capacitor/core');
    const RIVLHealthConnect = registerPlugin('RIVLHealthConnect');
    const result = await RIVLHealthConnect.requestWorkoutReadPermission();
    if (!result?.granted) throw new Error('Workout access was not granted in Health Connect.');
  }
  return { platform };
}

async function readRecent() {
  const { Capacitor, HealthFitness } = await plugin();
  const platform = Capacitor.getPlatform();
  const start = new Date(Date.now() - 30 * DAY);
  const end = new Date(Date.now() + DAY);
  const query = (variable) => HealthFitness.getData({ parameters: JSON.stringify({
    Variable: variable, StartDate: iso(start), EndDate: iso(end), TimeUnit: 'DAY',
    OperationType: 'SUM', TimeUnitLength: 1, AdvancedQueryReturnType: 'ALL_DATA', AdvancedQueryResultType: 'RAW_DATA'
  }) });
  const stepsResult = await query('STEPS');
  if (platform === 'ios') {
    const result = await HealthFitness.getWorkoutData({ parameters: JSON.stringify({ WorkoutTypeVariables: [], StartDate: iso(start), EndDate: iso(end) }) });
    const activities = workoutItems(result);
    for (const p of pointsFromQuery(stepsResult)) {
      const date = new Date(p.date); date.setUTCHours(0,0,0,0);
      activities.push({ source_id: stableId('steps', date.toISOString().slice(0,10)), sport:'walking', metric:'steps', value:Math.round(p.value), title:'Daily steps · Apple Health', duration_min:0, started_at:iso(date) });
    }
    return { source: 'healthkit', activities };
  }
  const { registerPlugin } = await import('@capacitor/core');
  const RIVLHealthConnect = registerPlugin('RIVLHealthConnect');
  const sessionResult = await RIVLHealthConnect.readWorkouts({ days: 30 });
  const activities = Array.isArray(sessionResult?.activities) ? sessionResult.activities : [];
  for (const p of pointsFromQuery(stepsResult)) {
    const date = new Date(p.date); date.setUTCHours(0,0,0,0);
    activities.push({ source_id: stableId('steps', date.toISOString().slice(0,10)), sport:'walking', metric:'steps', value:Math.round(p.value), title:'Daily steps · Health Connect', duration_min:0, started_at:iso(date) });
  }
  return { source: 'health_connect', activities };
}

async function disconnect() {
  const { Capacitor, HealthFitness } = await plugin();
  if (Capacitor.getPlatform() === 'android') {
    await HealthFitness.disconnectFromHealthConnect();
    return { permissionRevoked: true };
  }
  return { permissionRevoked: false };
}

window.RIVLHealth = { connect, readRecent, disconnect };
