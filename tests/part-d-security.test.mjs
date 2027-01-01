import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.py', import.meta.url), 'utf8');

test('profile has a real danger zone and blocked-athletes list', () => {
  assert.match(app, /DANGER ZONE/);
  assert.match(app, /data-action="delete-account"/);
  assert.match(app, /BLOCKED ATHLETES/);
  assert.match(app, /api\('\/blocks'\)/);
  assert.match(app, /data-action="unblock-user"/);
  assert.match(css, /\.danger-zone\{/);
});

test('delete-account modal asks for the password and clears local state', () => {
  assert.match(app, /data-form="delete-account"/);
  assert.match(app, /name="password" type="password" autocomplete="current-password"/);
  assert.match(app, /api\('\/me',\{method:'DELETE',body:\{password:fd\.get\('password'\)\}/);
  assert.match(app, /clearSession\(\{keepIdentity:false\}\)/);
  assert.match(app, /Object\.keys\(localStorage\)\.filter\(k=>k\.startsWith\('rivl'\)\)/);
  assert.match(app, /sessionStorage\.clear\(\)/);
  assert.match(app, /Deleting…/); // busy state label
  assert.match(app, /showAuth\('login'\);toast\('Your account and data have been deleted\.'\)/);
});

test('report and block entry points exist everywhere people appear', () => {
  // Feed post card, friends list, DM header, find-friends results.
  assert.match(app, /data-action="report-post"/);
  assert.ok((app.match(/data-action="block-user"/g) || []).length >= 5,
    'block buttons on post/friend/request/DM/search rows');
  assert.ok((app.match(/data-action="report-user"/g) || []).length >= 2,
    'report buttons on friend row and DM header');
  assert.match(app, /function openReport\(targetType,id,label\)/);
  assert.match(app, /function openBlockUser\(id,name\)/);
  assert.match(app, /data-form="report"/);
  assert.match(app, /data-form="block-user"/);
  // No prompt()-based reporting and no claim of a review queue UI.
  assert.doesNotMatch(app, /prompt\('Why are you reporting/);
  assert.doesNotMatch(app, /Report submitted for review/);
});

test('server exposes the Part D endpoints and limits', () => {
  assert.match(server, /path=='\/api\/me' and method=='DELETE'/);
  assert.match(server, /path=='\/api\/blocks' and method=='GET'/);
  assert.match(server, /path=='\/api\/unblock' and method=='POST'/);
  assert.match(server, /class SlidingWindowLimiter/);
  assert.match(server, /'Retry-After':retry_after/);
  assert.match(server, /def delete_account\(c, uid\)/);
});
