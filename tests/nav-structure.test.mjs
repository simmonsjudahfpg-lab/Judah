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

test('desktop sidebar has every primary section incl. Stats, Squads, More', () => {
  const sidebar = html.match(/<aside class="sidebar">[\s\S]*?<\/aside>/)?.[0] ?? '';
  const pages = [...sidebar.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(pages, ['today', 'plan', 'habits', 'focus', 'coach', 'home',
    'compete', 'activity', 'social', 'friends', 'messages', 'stats', 'squads', 'more']);
  const labels = [...sidebar.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
  for (const label of ['Today', 'Plan', 'Habits', 'Focus', 'Coach', 'Train', 'More', 'Stats & records', 'Squads']) {
    assert.ok(labels.includes(label), `sidebar missing ${label}`);
  }
});

test('every nav item maps to a real renderer and heading', () => {
  const renderers = app.match(/const PAGE_RENDERERS=\{([^}]+)\}/)?.[1] ?? '';
  const headings = app.match(/const PAGE_HEADINGS=\{([^}]+)\}/)?.[1] ?? '';
  const navPages = [...new Set([...html.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]))];
  assert.ok(navPages.length >= 14);
  for (const page of navPages) {
    assert.match(renderers, new RegExp(`\\b${page}:render\\w+`), `${page} has no renderer`);
    assert.match(headings, new RegExp(`\\b${page}:`), `${page} has no heading`);
  }
  // Profile is reached from the sidebar profile button / More, not a nav item.
  assert.match(renderers, /\bprofile:renderProfile/);
});

test('sidebar clicks are delegated for BOTH nav groups (Stats/Squads were dead)', () => {
  // Regression: only #sideNav had a listener; the lower nav (Stats/Squads)
  // had none. Delegation now lives on #appShell, covering both sidebar
  // groups, the mobile nav and in-page [data-page] buttons exactly once.
  assert.match(app, /\$\('#appShell'\)\.addEventListener\('click',navClick\)/);
  assert.match(html, /id="sideNavLower"/);
});

test('sign-in lands on Today, not wherever the last session left off', () => {
  assert.equal((app.match(/showApp\('today'\)/g) ?? []).length, 3,
    'login, register/demo and session restore all land on Today');
});

test('nav badges start hidden so a failed refresh cannot show a red 0', () => {
  assert.match(html, /id="requestCount" class="nav-count alert hidden"/);
  assert.match(html, /id="challengeCount" class="nav-count hidden"/);
  assert.match(app, /Promise\.allSettled\(\[api\('\/friend-requests'\)/);
});

test('revisits paint from cache; skeleton is first-load only', () => {
  assert.match(app, /createPageCache/);
  assert.match(app, /data-page-skeleton/);
  assert.doesNotMatch(app, /Loading your space<\/strong>/);
  assert.match(app, /pageCache\.clear\(\)/);
});
