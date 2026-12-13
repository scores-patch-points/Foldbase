// matrix-servers.mjs: frictionless first, then known gates last; unknown in the
// middle. Closed servers never list. Reasons ride along for the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rankServers } from '../matrix-servers.mjs';

const NOW = Date.now();
const day = 864e5;
const iso = (daysAgo) => new Date(NOW - daysAgo * day).toISOString();
const S = (o) => ({ name: 'x', registration: { open: true }, ...o });

test('closed servers never list, even frictionless ones', () => {
  const out = rankServers({ servers: [S({ name: 'shut', registration: { open: false, email_required: false, captcha: false } })] });
  assert.deepEqual(out, []);
});

test('known frictionless first, unknown middle, known gates last', () => {
  const out = rankServers({
    servers: [
      S({ name: 'gated', registration: { open: true, email_required: true, captcha: true } }),
      S({ name: 'mystery' }),
      S({ name: 'easy', client_domain: 'matrix.easy', registration: { open: true, email_required: false, captcha: false, recaptcha: false, hcaptcha: false } }),
    ],
  }, { now: NOW });
  assert.deepEqual(out.map((o) => o.name), ['easy', 'mystery', 'gated']);
  assert.ok(out[0].reasons.includes('no email needed') && out[0].reasons.includes('no captcha'));
});

test('published rules and fresher versions win inside a tier', () => {
  const out = rankServers({
    servers: [
      S({ name: 'old', software: 'Synapse', version: '1.100.0', last_check: iso(5) }),
      S({ name: 'ruled', software: 'Synapse', version: '1.100.0', last_check: iso(200), info: { rules: 'https://r/rules' } }),
      S({ name: 'fresh', software: 'Synapse', version: '1.166.0', last_check: iso(5) }),
    ],
  }, { now: NOW, count: 3 });
  assert.equal(out[0].name, 'ruled', 'rules beat freshness inside the tier');
  assert.equal(out[1].name, 'fresh');
});

test('jurisdictions spread: a second country beats a second server in the first', () => {
  const mk = (name, j) => S({ name, software: 'Synapse', version: '1.160.0', last_check: iso(5), info: { jurisdiction: j, rules: 'https://x' } });
  const out = rankServers({ servers: [mk('a1', 'Germany'), mk('a2', 'Germany'), mk('b1', 'Norway')] }, { now: NOW, count: 2 });
  assert.deepEqual(out.map((o) => o.name), ['a1', 'b1']);
});

test('a missing directory ranks nothing, loudly', () => {
  assert.deepEqual(rankServers(null), []);
  assert.deepEqual(rankServers({}), []);
});
