import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
const partC = css.slice(css.indexOf('Part C: type scale'));
assert.ok(partC.length > 1000, 'Part C CSS layer present');

// The copy helpers are plain functions in app.js; lift that slice and run it.
const helpersSrc = app.slice(app.indexOf('function nfmt'), app.indexOf('function sportIcon'));
const { plural, kmLabel, greetingName, metricLabel } = new Function(
  `${helpersSrc}; return { plural, kmLabel, greetingName, metricLabel };`,
)();

test('pluralisation: 1 session / 2 sessions, 1 athlete, 1 recent session', () => {
  assert.equal(plural(1, 'recent session'), '1 recent session');
  assert.equal(plural(2, 'recent session'), '2 recent sessions');
  assert.equal(plural(1, 'athlete'), '1 athlete');
  assert.equal(plural(0, 'ATHLETE'), '0 ATHLETEs');
  assert.match(app, /plural\(d\.activities\.length,'recent session'\)/);
  assert.doesNotMatch(app, /\} recent sessions/);
  assert.doesNotMatch(app, /\} athletes/);
});

test('units are consistent: 0.0 km / 1.0 km, spaced, one decimal', () => {
  assert.equal(kmLabel(0), '0.0 km');
  assert.equal(kmLabel(1), '1.0 km');
  assert.equal(kmLabel(12.34), '12.3 km');
  assert.equal(metricLabel('distance_km', 0), '0.0 km');
  assert.equal(metricLabel('sessions', 1), '1 session');
  assert.equal(metricLabel('steps', 1), '1 step');
  assert.equal(metricLabel('minutes', 45), '45 min');
  assert.match(app, /kmNumber\(st\.totals\.distance_km\)/);
  assert.doesNotMatch(app, /font-size:11px;color:#8d988e/);
});

test('streak reads "1 day" / "2 days" with a space', () => {
  assert.match(app, /\$\{st\.streak\} <small class="stat-unit">day\$\{st\.streak===1\?'':'s'\}<\/small>/);
});

test('greeting uses the full display name, username as fallback', () => {
  assert.equal(greetingName({ display_name: 'RIVL QA Test', username: 'rivl_qa_test' }), 'RIVL QA Test');
  assert.equal(greetingName({ display_name: '  ', username: 'judah' }), 'judah');
  assert.equal(greetingName({}), 'athlete');
  assert.match(app, /What's the move, \$\{esc\(greetingName\(S\.user\)\)\}\?/);
});

test('register form labels the identity field Email (login keeps Email or username)', () => {
  assert.match(html, /<label id="identityLabel" for="identityInput">Email or username<\/label>/);
  assert.match(app, /idLabel\.textContent=reg\?'Email':'Email or username'/);
  assert.match(app, /idInput\.type=reg\?'email':'text'/);
});

test('proof-photo camera icon can no longer expand to fill the modal', () => {
  // Bare icon() SVGs get a default size in button/label/stat/empty contexts.
  assert.match(partC, /button svg,label svg[^{]*\{[^}]*width:17px;height:17px;flex:none/);
  assert.match(partC, /\.upload-label svg\{width:18px;height:18px/);
  assert.match(partC, /\.upload-label\{[^}]*min-height:46px[^}]*white-space:nowrap/);
});

test('modal head/footer stay put and the body scrolls on short screens', () => {
  assert.match(partC, /\.modal\{display:flex;flex-direction:column;max-height:calc\(100dvh/);
  assert.match(partC, /\.modal-body\{overflow-y:auto;min-height:0/);
  assert.match(partC, /\.modal-footer\{flex:none/);
  // showModal moves .modal-actions into the footer and re-associates submit.
  assert.match(app, /actions\.classList\.add\('modal-footer'\);modal\.append\(actions\)/);
  assert.match(app, /b\.setAttribute\('form',form\.id\)/);
  // Busy-state lookup still finds the moved submit button.
  assert.match(app, /#modalRoot \.modal-actions button\[type=submit\]/);
});

test('boot splash paints inline and is removed when auth or app shows', () => {
  assert.match(html, /id="bootSplash" role="status"/);
  assert.match(html, /boot-spinner/);
  assert.match(html, /@media\(prefers-reduced-motion:reduce\)\{#bootSplash \.boot-spinner\{animation:none/);
  assert.match(html, /Still loading — check your connection, then reload\./);
  assert.match(html, /splash\.remove\(\)/); // failsafe: overlay can never trap the user
  assert.match(app, /function removeBootSplash\(\)\{document\.getElementById\('bootSplash'\)\?\.remove\(\)\}/);
  assert.match(app, /function showAuth\(mode='login'\)\{removeBootSplash\(\);/);
  assert.match(app, /function showApp\(page\)\{removeBootSplash\(\);/);
});

test('type scale: readable body/labels and lifted secondary contrast', () => {
  assert.match(partC, /:root\{--muted:#a3ada5\}/);
  assert.match(partC, /body\{font-size:15px/);
  assert.match(partC, /\.tiny\{font-size:12px/);
  assert.match(partC, /\.field label\{font-size:12px/);
  assert.match(partC, /\.field input,\.field textarea,\.field select,\.select-input\{font-size:14\.5px/);
  assert.match(partC, /\.page-heading p\{font-size:14px/);
  assert.match(partC, /\.activity-main p\{font-size:12\.5px/);
  assert.match(partC, /\.mobile-nav button\{font-size:11px\}/);
});

test('button labels do not wrap; heading actions flex instead of squeezing', () => {
  assert.match(partC, /\.btn\{[^}]*white-space:nowrap;flex:none/);
  assert.match(partC, /\.heading-actions\{display:flex;width:auto;flex:none;flex-wrap:wrap/);
  assert.match(partC, /\.heading-actions \.btn\{flex:1 1 auto;min-width:min-content\}/);
});

test('empty slabs tightened; messages has a real empty state', () => {
  assert.match(partC, /\.profile-cover\{height:74px/);
  assert.match(partC, /\.chat-layout\{min-height:0\}/);
  assert.match(partC, /\.chat-messages\{min-height:230px\}/);
  assert.match(app, /No conversations yet/);
  assert.match(app, /data-page="friends">Find friends<\/button>/);
  assert.match(app, /empty-state empty-state-compact/);
});
