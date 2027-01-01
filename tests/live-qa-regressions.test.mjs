import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../web/sw.js', import.meta.url), 'utf8');
const swPublic = readFileSync(new URL('../web/public/sw.js', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.py', import.meta.url), 'utf8');

test('boot overlay can never trap the user (live QA: permanent splash)', () => {
  // Inline failsafe removes splash + reveals auth even if bundle is stale.
  assert.match(html, /splash\.remove\(\)/);
  assert.match(html, /auth\.classList\.remove\('hidden'\)/);
  assert.match(html, /\},10000\);/);
  // Boot shows the shell and drops the splash BEFORE any await/fetch.
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('function setAuthBusy'));
  assert.ok(boot.indexOf("showAuth('login');removeBootSplash()") < boot.indexOf('await restoreSession()'),
    'splash clears before session restore fetch');
  assert.match(boot, /finally\{removeBootSplash\(\)\}/);
  // Cache-busting asset URLs so an old SW cannot pair new HTML with old JS.
  assert.match(html, /app\.js\?v=/);
  assert.match(html, /styles\.css\?v=/);
});

test('every nav item in both sidebars + mobile nav actually navigates', () => {
  // Simulate clicks through the real navClick handler.
  const src = app.slice(app.indexOf('function navClick'), app.indexOf('const PRIMARY_PAGES'));
  const visited = [];
  const S = { page: 'today', viewKey: 'today' };
  const navigate = (page) => visited.push(page);
  const navClick = new Function('S', 'navigate', `${src}; return navClick;`)(S, navigate);
  const groups = {
    sideNav: html.match(/<nav class="side-nav" id="sideNav">[\s\S]*?<\/nav>/)?.[0] ?? '',
    sideNavLower: html.match(/<nav class="side-nav" id="sideNavLower">[\s\S]*?<\/nav>/)?.[0] ?? '',
    mobileNav: html.match(/<nav class="mobile-nav" id="mobileNav"[\s\S]*?<\/nav>/)?.[0] ?? '',
  };
  assert.match(groups.sideNavLower, /data-page="stats"/);
  assert.match(groups.sideNavLower, /data-page="squads"/);
  assert.match(groups.sideNavLower, /data-page="more"/);
  for (const [name, group] of Object.entries(groups)) {
    const pages = [...group.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]);
    assert.ok(pages.length >= 3, `${name} has items`);
    for (const page of pages) {
      const before = visited.length;
      navClick({ target: { closest: () => ({ dataset: { page } }) } });
      assert.equal(visited.length, before + 1, `${name} ${page} click navigates`);
      assert.equal(visited.at(-1), page);
    }
  }
  // One delegation point covering sidebar, mobile nav and page content.
  assert.match(app, /\$\('#appShell'\)\.addEventListener\('click',navClick\)/);
  // pageClick must not double-handle data-page.
  const pageClick = app.slice(app.indexOf('function pageClick'), app.indexOf('async function pageSubmit'));
  assert.doesNotMatch(pageClick, /closest\('\[data-page\]'\)/);
});

test('page renders time out into an error/retry state, never hang', async () => {
  const src = app.slice(app.indexOf('function withRenderTimeout'), app.indexOf('async function renderPage'));
  const withRenderTimeout = new Function(`${src}; return withRenderTimeout;`)();
  await assert.rejects(withRenderTimeout(new Promise(() => {}), 20), /took too long/);
  assert.equal(await withRenderTimeout(Promise.resolve('ok'), 1000), 'ok');
  assert.match(app, /await withRenderTimeout\(render\(\)\)/);
  assert.match(app, /data-action="reload-page">Try again/);
  // API calls have a default timeout with AbortController fallback.
  assert.match(app, /timeoutMs=15000/);
  assert.match(app, /new AbortController\(\)/);
  assert.doesNotMatch(app, /AbortSignal\.timeout/);
});

test('Today and Profile survive partial endpoint failure', () => {
  const today = app.slice(app.indexOf('async function renderToday'), app.indexOf('async function renderPlan'));
  assert.match(today, /Promise\.allSettled/);
  assert.match(today, /Some of today could not load/);
  const profile = app.slice(app.indexOf('async function renderProfile'), app.indexOf('function openLog'));
  assert.match(profile, /Promise\.allSettled/);
  // Danger zone is in the rendered profile output with the exact label,
  // regardless of stats/friends/blocks succeeding.
  assert.match(profile, /DANGER ZONE — DELETE ACCOUNT/);
  assert.match(profile, /data-action="delete-account">Delete account<\/button>/);
});

test('landing is Today for register, login and session restore', () => {
  assert.equal((app.match(/showApp\('today'\)/g) ?? []).length, 3);
  assert.match(html, /<strong id="pageHeading">Today<\/strong>/);
});

test('service worker updates reach returning users', () => {
  assert.equal(sw, swPublic, 'web/sw.js and web/public/sw.js identical');
  assert.match(sw, /rivl-shell-v4/);
  assert.match(sw, /skipWaiting\(\)/);
  assert.match(sw, /clients\.claim\(\)/);
  assert.match(sw, /Promise\.allSettled\(SHELL\.map/); // one 404 cannot block install
  assert.match(sw, /Network-first/);
  assert.match(sw, /ignoreSearch:true/);
  // Every precached shell file exists locally (missing icons broke addAll).
  const shell = sw.match(/const SHELL=\[([^\]]+)\]/)[1]
    .split(',').map(x => x.trim().replace(/^'|'$/g, ''));
  for (const url of shell) {
    if (url === '/') continue;
    assert.ok(existsSync(new URL(`../web${url}`, import.meta.url)), `shell file ${url} exists`);
  }
  assert.match(app, /updateViaCache:'none'/);
  assert.match(app, /controllerchange/);
});

test('server sends no-cache for shell assets', () => {
  assert.match(server, /Cache-Control','no-cache, must-revalidate'/);
  assert.match(server, /file\.suffix in \('\.html','\.js','\.css','\.webmanifest'\)/);
});

test('identity prefilled after sign-out; auth busy state visible', () => {
  assert.match(app, /idField\.value=reg\?'':\(S\.identity\|\|''\)/);
  assert.match(app, /sessionStore\.saveIdentity\(S\.identity\)/);
  assert.match(app, /localStorage\.getItem\('rivl_identity'\)/);
  assert.match(app, /btn\.classList\.add\('is-busy'\)/);
  assert.match(app, /setAttribute\('aria-busy','true'\)/);
  assert.match(css, /\.btn\.is-busy::before/);
});

test('camera icon capped; copy fixes present', () => {
  assert.match(css, /\.upload-label svg,\.btn svg,label svg\{max-width:20px;max-height:20px/);
  assert.match(app, /plural\(st\.streak,'day'\)/); // "1 day", never "1 days"
  assert.doesNotMatch(app, /streak\+' days'/);
  assert.match(app, /idLabel\.textContent=reg\?'Email':'Email or username'/);
});
