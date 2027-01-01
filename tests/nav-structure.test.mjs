import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');

test('mobile bottom nav is exactly Today, Plan, Train, Coach, More', () => {
  const nav = html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)?.[0] ?? '';
  const pages = [...nav.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(pages, ['today', 'plan', 'activity', 'coach', 'more']);
  const labels = [...nav.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
  assert.deepEqual(labels, ['Today', 'Plan', 'Train', 'Coach', 'More']);
});

test('every existing view is reachable from More or the primary nav', () => {
  for (const page of ['habits', 'focus', 'home', 'compete', 'social', 'friends', 'messages', 'squads', 'stats', 'profile']) {
    assert.match(app, new RegExp(`item\\('${page}'|data-page="${page}"`), `${page} missing from More`);
  }
  assert.match(app, /function renderMore\(\)/);
});

test('More highlights when the current view lives under More', () => {
  assert.match(app, /PRIMARY_PAGES=\['today','plan','activity','coach'\]/);
  assert.match(app, /b\.dataset\.page==='more'&&!PRIMARY_PAGES\.includes\(page\)/);
});

test('bottom nav does not scroll horizontally and keeps safe-area padding', () => {
  assert.match(css, /\.mobile-nav\{display:grid;grid-template-columns:repeat\(5,1fr\);overflow:visible/);
  assert.match(css, /--rivl-safe-bottom/);
});
