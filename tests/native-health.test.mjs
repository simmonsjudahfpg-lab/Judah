import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { sportFrom, workoutItems, pointsFromQuery } = await import('../web/native-health.js');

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
});

test('step aggregates normalize into dated step activities', () => {
  const points = pointsFromQuery({ results: JSON.stringify([{ Date: '2026-12-24T00:00:00Z', Value: 1234, Unit: 'count' }]) });
  assert.equal(points.length, 1);
  assert.equal(points[0].value, 1234);
  assert.equal(points[0].date.toISOString(), '2026-12-24T00:00:00.000Z');
});
