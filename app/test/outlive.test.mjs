// What the "Will it still sync?" card says (outlive.mjs), checked against a second statement of the rule: take the lost ones away and see what is left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outlive, isOurs, PUBLIC_ROUTES } from '../outlive.mjs';
import { vetRoute } from '../route-policy.mjs';
import { placeKind } from '../network-plan.mjs';
import { operatorOf } from '../repack.mjs';
const up = (...u) => u.map((uri) => ({ uri, ok: true })), CF = 'relay:https://foldbase.prometheoid.workers.dev', CF2 = 'relay:https://eodb.prometheoid.workers.dev', G = 'relay:https://hyphae.social/relay', HOME = 'relay:https://abc.lhr.life';
const levels = (o) => { const r = outlive(o); return [r.ours.level, r.company.level]; };
test('the default places are all Foldbase\u2019s: a company may go, Foldbase may not', () => {
  assert.deepEqual(levels({ places: up(CF, CF2, G, 'nostr:wss://nos.lol') }), ['no', 'yes'], 'an introducer keeps nothing and does not count');
  assert.deepEqual(levels({ places: up(CF, CF2) }), ['no', 'no'], 'two addresses at one company are one');
});
test('public relays carry it without Foldbase, and one alone is said to be one', () => {
  assert.deepEqual(levels({ places: up(CF, ...PUBLIC_ROUTES) }), ['yes', 'yes']); assert.deepEqual(levels({ places: up(CF, PUBLIC_ROUTES[0]) }), ['some', 'yes']);
  assert.deepEqual(levels({ places: PUBLIC_ROUTES.map((uri) => ({ uri, ok: false })) }), ['no', 'no'], 'one that does not answer does not count');
});
test('a computer at home, a folder and straight connections are "only while", never a yes', () => {
  assert.deepEqual(levels({ places: up(CF, HOME), reach: HOME }), ['some', 'some']); assert.match(outlive({ places: up(CF, HOME), reach: HOME }).ours.say, /while the computer/);
  assert.deepEqual(levels({ places: up(CF, 'mailbox:http://127.0.0.1:8855#t') }), ['some', 'some']); assert.deepEqual(levels({ places: up(CF), direct: true }), ['some', 'some']);
});
test('a store in one account counts for one person\u2019s devices and not for other people', () => { assert.equal(levels({ places: up(CF, 'jmap:api.fastmail.com') })[0], 'some'); assert.equal(levels({ places: up(CF, 'jmap:api.fastmail.com'), people: 2 })[0], 'no'); });
test('over every mix of places: "yes" only if two others are left without ours, and if any one company can go', () => {
  const all = [CF, CF2, G, ...PUBLIC_ROUTES, 'mailbox:https://box.example#t'];
  for (let m = 0; m < 1 << all.length; m++) { const p = all.filter((_, i) => m >> i & 1), [ours, company] = levels({ places: up(...p) }), ops = [...new Set(p.map(operatorOf))]; assert.equal(ours === 'yes', new Set(p.filter((u) => !isOurs(u)).map(operatorOf)).size >= 2); assert.equal(company === 'yes', ops.length > 0 && ops.every((o) => p.some((u) => operatorOf(u) !== o))); }
});
test('the public relays offered are ones the log may name, and are described', () => { for (const u of PUBLIC_ROUTES) { assert.equal(vetRoute(u).ok, true); assert.equal(placeKind(u).id, 'nostrbox'); } assert.equal(isOurs('relay:https://nothyphae.social'), false); });
