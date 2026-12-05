import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beta, order, record, relayUrls } from '../paths.mjs';

const seeded = (s) => () => (s = (s * 48271) % 2147483647) / 2147483647;
const t = (way, ok, ms, extra = {}) => ({ peer: 'aaaa', net: 'wifi', way, ok, ms, ...extra });

test('a way that keeps failing is seldom tried first, and is still tried now and then', () => {
  const traces = [...Array(12)].map(() => t('any', false, 20000)).concat([...Array(12)].map(() => t('relay', true, 900)));
  const random = seeded(7); let firstRelay = 0;
  for (let i = 0; i < 1000; i++) firstRelay += order(traces, { peer: 'aaaa', net: 'wifi', hasRelay: true, random })[0].way === 'relay' ? 1 : 0;
  assert.ok(firstRelay > 950 && firstRelay <= 1000, String(firstRelay));
});
test('with no record either may go first, and one network says nothing about another', () => {
  const random = seeded(11); let relay = 0;
  for (let i = 0; i < 1000; i++) relay += order([t('any', false, 1, { net: 'cellular' })], { peer: 'aaaa', net: 'wifi', hasRelay: true, random })[0].way === 'relay' ? 1 : 0;
  assert.ok(relay > 350 && relay < 650, String(relay));
  assert.deepEqual(order([], { peer: 'aaaa', net: 'wifi', hasRelay: false }).map((x) => x.way), ['any'], 'no relay set up, no relay tried');
});
test('the record counts and times only this peer, network and way', () => {
  assert.deepEqual(record([t('any', true, 100), t('any', true, 300), t('any', false, 9), t('relay', true, 5), t('any', true, 7, { peer: 'bbbb' })], { peer: 'aaaa', net: 'wifi', way: 'any' }), { tries: 3, ok: 2, failed: 1, ms: 200 });
  assert.equal(beta(1, 1, () => 0.25), 0.25);
});
test('only real relay addresses are accepted', () => {
  assert.deepEqual(relayUrls('turn:v.example.org:3478 turns:v.example.org:5349?transport=tcp'), ['turn:v.example.org:3478', 'turns:v.example.org:5349?transport=tcp']);
  for (const bad of ['', 'https://v.example.org', 'turn:v.example.org/<x>', 'stun:v.example.org']) assert.equal(relayUrls(bad), null, bad);
});
