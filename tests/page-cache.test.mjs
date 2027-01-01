import test from 'node:test';
import assert from 'node:assert/strict';
import { createPageCache, createInFlightGuard } from '../web/page-cache.js';

test('page cache paints revisits instantly and knows when to refresh', () => {
  let now = 1000;
  const cache = createPageCache({ freshMs: 10000, now: () => now });
  assert.equal(cache.get('today'), undefined);
  cache.set('today', '<p>today</p>');
  const hit = cache.get('today');
  assert.equal(hit.value, '<p>today</p>');
  assert.equal(cache.isFresh(hit), true, 'fresh entry: paint, no background fetch');
  now += 10001;
  assert.equal(cache.isFresh(cache.get('today')), false, 'stale entry: paint, then refresh');
  assert.equal(cache.get('today').value, '<p>today</p>', 'stale value still paints instantly');
});

test('mutation invalidation and per-page delete work', () => {
  const cache = createPageCache();
  cache.set('today', 'a'); cache.set('plan', 'b');
  cache.delete('today');
  assert.equal(cache.get('today'), undefined);
  assert.equal(cache.get('plan').value, 'b');
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.get('plan'), undefined);
});

test('cache evicts least-recently-used beyond maxEntries', () => {
  const cache = createPageCache({ maxEntries: 2 });
  cache.set('a', 1); cache.set('b', 2);
  cache.get('a'); // a now most-recently used
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a').value, 1);
  assert.equal(cache.get('c').value, 3);
});

test('in-flight guard blocks double-taps and always releases', async () => {
  const guard = createInFlightGuard();
  let runs = 0;
  const slow = () => new Promise(resolve => setTimeout(() => { runs++; resolve('done'); }, 20));
  const [first, second] = await Promise.all([guard.run('auth', slow), guard.run('auth', slow)]);
  assert.equal(first, 'done');
  assert.equal(second, false, 'second tap while busy is ignored');
  assert.equal(runs, 1);
  assert.equal(guard.isBusy('auth'), false);
  await assert.rejects(guard.run('auth', async () => { throw new Error('nope'); }), /nope/);
  assert.equal(guard.isBusy('auth'), false, 'released after failure so retry works');
  assert.equal(await guard.run('other', async () => 42), 42, 'different keys run independently');
});
