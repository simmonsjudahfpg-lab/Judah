import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const {
  sportFrom, workoutItems, pointsFromQuery, stepActivities, dedupeActivities,
  healthPermissionRequest, classifyHealthError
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
