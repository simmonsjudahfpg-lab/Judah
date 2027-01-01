import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const {
  sportFrom, workoutItems, pointsFromQuery, stepActivities, dedupeActivities,
  healthPermissionRequest, classifyHealthError, withTimeout, pollGrantedPermissions
} = await import('../web/native-health.js');

test('Apple Health workout numeric types map to the intended RIVL sports', () => {
  assert.equal(sportFrom(13), 'cycling');
  assert.equal(sportFrom(28), 'krav_maga');
  assert.equal(sportFrom(37), 'running');
  assert.equal(sportFrom(41), 'football');
  assert.equal(sportFrom(46), 'swimming');
  assert.equal(sportFrom(48), 'tennis');
  assert.equal(sportFrom(50), 'gym');
  assert.equal(sportFrom(52), 'walking');
});

test('Health workout string names are normalized', () => {
  assert.equal(sportFrom('martialArts'), 'krav_maga');
  assert.equal(sportFrom('soccer'), 'football');
  assert.equal(sportFrom('traditionalStrengthTraining'), 'gym');
  assert.equal(sportFrom('something unfamiliar'), 'other');
});

test('Apple Health workout records normalize dates, duration, sport and distance', () => {
  const rows = workoutItems({ results: JSON.stringify([{
    UUID: 'apple-workout-1', ActivityType: 37,
    StartDate: '2026-12-24T08:00:00Z', EndDate: '2026-12-24T08:30:00Z',
    TotalDistance: 5000, DistanceUnit: 'm'
  }]) });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_id, 'workout:apple-workout-1');
  assert.equal(rows[0].sport, 'running');
  assert.equal(rows[0].metric, 'distance_km');
  assert.equal(rows[0].value, 5);
  assert.equal(rows[0].duration_min, 30);
  assert.equal(rows[0].title, 'Running · Apple Health');
});

test('step aggregates normalize into dated step activities', () => {
  const points = pointsFromQuery({ results: JSON.stringify([{ Date: '2026-12-24T00:00:00Z', Value: 1234, Unit: 'count' }]) });
  assert.equal(points.length, 1);
  assert.equal(points[0].value, 1234);
  assert.equal(points[0].date.toISOString(), '2026-12-24T00:00:00.000Z');
});

test('step activities keep one largest total per day with a stable source id', () => {
  const rows = stepActivities({ results: JSON.stringify([
    { Date: '2026-12-24T00:00:00Z', Value: 1000 },
    { Date: '2026-12-24T12:00:00Z', Value: 2500 },
    { Date: '2026-12-25T00:00:00Z', Value: 900 }
  ]) }, 'Health Connect');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].source_id, 'steps:2026-12-24');
  assert.equal(rows[0].value, 2500);
  assert.equal(rows[0].title, 'Daily steps · Health Connect');
  assert.equal(rows[1].value, 900);
});

test('duplicate activities collapse by source id before upload', () => {
  const rows = dedupeActivities([
    { source_id: 'a', value: 1 }, { source_id: 'a', value: 2 }, { source_id: 'b', value: 3 }, {}
  ]);
  assert.deepEqual(rows.map(r => [r.source_id, r.value]), [['a', 2], ['b', 3]]);
});

/* Shapes below are the installed @capacitor/health-fitness 1.0.5 contract
 * (dist/esm/definitions.d.ts): JSON-encoded descriptor strings only. */
test('Android plugin permission request asks only for steps and distance, read-only', () => {
  const request = healthPermissionRequest('android');
  assert.deepEqual(JSON.parse(request.customPermissions), [
    { Variable: 'STEPS', AccessType: 'READ' },
    { Variable: 'DISTANCE', AccessType: 'READ' }
  ]);
  for (const group of ['allVariables', 'fitnessVariables', 'healthVariables', 'profileVariables', 'workoutVariables']) {
    assert.deepEqual(JSON.parse(request[group]), { IsActive: false, AccessType: 'READ' }, group);
  }
  const serialized = JSON.stringify(request);
  for (const forbidden of ['HEART_RATE', 'SLEEP', 'WEIGHT', 'CALORIES', 'WRITE']) {
    assert.ok(!serialized.includes(forbidden), `must not request ${forbidden}`);
  }
});

test('iOS plugin permission request asks for steps plus workouts, read-only', () => {
  const request = healthPermissionRequest('ios');
  assert.deepEqual(JSON.parse(request.customPermissions), [
    { Variable: 'STEPS', AccessType: 'READ' }
  ]);
  assert.deepEqual(JSON.parse(request.workoutVariables), { IsActive: true, AccessType: 'READ' });
  for (const group of ['allVariables', 'fitnessVariables', 'healthVariables', 'profileVariables']) {
    assert.equal(JSON.parse(request[group]).IsActive, false, group);
  }
});

test('health errors classify into UI states without losing the original detail', () => {
  const variableError = classifyHealthError(new Error('There was an error requesting the variable permissions'));
  assert.equal(variableError.kind, 'permission-request');
  assert.match(variableError.message, /could not open the permission request/);
  assert.equal(variableError.detail, 'There was an error requesting the variable permissions');

  const denied = Object.assign(new Error('RIVL does not have permission to read workouts from Health Connect.'), { code: 'HC_PERMISSION_DENIED' });
  assert.equal(classifyHealthError(denied).kind, 'denied');

  const unavailable = Object.assign(new Error('Health Connect is not available on this device.'), { code: 'HC_UNAVAILABLE' });
  assert.equal(classifyHealthError(unavailable).kind, 'unavailable');

  assert.equal(classifyHealthError(new Error('network exploded')).kind, 'error');
  assert.equal(classifyHealthError(new Error('network exploded')).message, 'network exploded');
});

/* Regression: on a Galaxy A55 the Health Connect permission callback was
 * lost after the user granted access, leaving the UI stuck on "Waiting for
 * the health permission screen" forever. Native calls are now time-boxed
 * and the permission flow polls granted status as a fallback. */
test('withTimeout rejects a native promise that never settles', async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 20, 'Health Connect permission screen'),
    (error) => error.kind === 'timeout' && error.code === 'HC_TIMEOUT'
  );
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000), 'ok');
  await assert.rejects(
    withTimeout(Promise.reject(new Error('boom')), 1000),
    /boom/
  );
});

test('pollGrantedPermissions completes when the grant appears despite a lost callback', async () => {
  let calls = 0;
  const granted = await pollGrantedPermissions(async () => {
    calls++;
    return { granted: calls < 3
      ? { steps: false, distance: false, exercise: false }
      : { steps: true, distance: true, exercise: true } };
  }, { attempts: 5, intervalMs: 1, sleepFn: async () => {} });
  assert.deepEqual(granted, { steps: true, distance: true, exercise: true });
  assert.equal(calls, 3);
});

test('pollGrantedPermissions gives up cleanly and survives status errors', async () => {
  const granted = await pollGrantedPermissions(async () => { throw new Error('not ready'); },
    { attempts: 3, intervalMs: 1, sleepFn: async () => {} });
  assert.equal(granted, null);
});

test('timeout errors classify into a retryable UI state', () => {
  const timeout = Object.assign(new Error('did not respond'), { kind: 'timeout', code: 'HC_TIMEOUT' });
  const classified = classifyHealthError(timeout);
  assert.equal(classified.kind, 'timeout');
  assert.match(classified.message, /did not respond in time/);
  assert.match(classified.message, /Try again/);
});

/* --- Health sync visibility regressions ---
 * Judah (Galaxy A55): Health Connect showed RIVL allowed but sync
 * appeared to do nothing. Steps must import on their own (no workout
 * needed), zero days must read as "checked, none found", and a re-sync
 * of identical data must read as "already up to date", not failure. */
const { bridgeStepActivities, summarizeActivities, healthSyncSummary } =
  await import('../web/native-health.js');

test('bridge steps-only days import without any workout', () => {
  const rows = bridgeStepActivities({ checkedDays: 31, days: [
    { date: '2026-12-30', steps: 0, started_at: '2026-12-29T22:00:00Z' },
    { date: '2026-12-31', steps: 8432, started_at: '2026-12-30T22:00:00Z' },
    { date: '2027-01-01', steps: 1204, started_at: '2026-12-31T22:00:00Z' }
  ] });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => [r.source_id, r.metric, r.value]),
    [['steps:2026-12-31', 'steps', 8432], ['steps:2027-01-01', 'steps', 1204]]);
  assert.equal(rows[1].started_at, '2026-12-31T22:00:00Z');
  assert.equal(rows[0].title, 'Daily steps · Health Connect');
});

test('bridge all-zero days are a real empty result, garbage is not', () => {
  assert.deepEqual(bridgeStepActivities({ checkedDays: 31, days: [
    { date: '2027-01-01', steps: 0, started_at: '2026-12-31T22:00:00Z' }] }), []);
  assert.equal(bridgeStepActivities(null), null);
  assert.equal(bridgeStepActivities({ results: '[]' }), null);
  assert.deepEqual(bridgeStepActivities({ days: [{ date: 'nope', steps: 5 }, { date: '2027-01-01', steps: -3 }] }), []);
});

test('plugin step buckets keep their local day, not the UTC day', () => {
  const localMidnight = new Date(2027, 0, 1, 0, 0, 0);
  const rows = stepActivities({ results: JSON.stringify([
    { Date: localMidnight.toISOString(), Value: 5000 }]) }, 'Health Connect');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_id, 'steps:2027-01-01');
});

test('plugin step shapes with Steps/count keys are not silently dropped', () => {
  const rows = stepActivities({ results: JSON.stringify({ Data: [
    { date: '2026-12-31', Steps: 7000 },
    { start_time: '2027-01-01T00:00:00Z', count: '2500' }
  ] }) }, 'Health Connect');
  assert.ok(rows.some(r => r.value === 7000));
  assert.ok(rows.some(r => r.value === 2500));
});

test('summarize counts step days, step total and workouts separately', () => {
  const found = summarizeActivities([
    { metric: 'steps', value: 8432 }, { metric: 'steps', value: 1204 },
    { metric: 'distance_km', value: 5.2, sport: 'running' },
    { metric: 'sessions', value: 1, sport: 'gym' }
  ]);
  assert.deepEqual(found, { total: 4, stepDays: 2, stepsTotal: 9636, workouts: 2 });
  assert.deepEqual(summarizeActivities([]), { total: 0, stepDays: 0, stepsTotal: 0, workouts: 0 });
});

test('sync summary distinguishes none-found, duplicates and real imports', () => {
  const none = healthSyncSummary({ found: summarizeActivities([]), checkedDays: 31 });
  assert.match(none, /no steps or workouts found/);
  assert.match(none, /last 31 days/);

  const found = summarizeActivities([{ metric: 'steps', value: 8432 }]);
  const dup = healthSyncSummary({ found, checkedDays: 31, imported: 0, updated: 0, duplicates: 1 });
  assert.match(dup, /Found 1 step day \(8,432 steps\) and 0 workouts/);
  assert.match(dup, /Already up to date/);

  const real = healthSyncSummary({ found, checkedDays: 31, imported: 1, updated: 0, duplicates: 0, rejected: 2 });
  assert.match(real, /imported 1 new, updated 0, 0 already up to date, rejected 2/);
});
