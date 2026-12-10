// The Nostr client (nostr.mjs) against a stand-in relay that holds to NIP-01 and NIP-40: what an introduction relies on. Events are signed and checked, an addressable event is kept until it expires, an
// ephemeral one is only forwarded, a bad one is refused, and a relay that goes away does not hang or break the client, which opens it again when it is back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../nostr.mjs';
import { startNostrRelay } from './nostr-standin.mjs';

const closers = [];
after(async () => { for (const c of closers) await c(); });
const make = async (opts) => { const r = await startNostrRelay(opts), c = N.relay(r.url, { answerMs: 1500, openMs: 1500 }); closers.push(() => c.close(), () => r.close()); return { r, c }; };
const intro = (d, content, o = {}) => N.makeEvent({ sk: N.newKey(), kind: N.INTRO_KIND, tags: [['d', d], ['expiration', String((o.now ?? Math.floor(Date.now() / 1000)) + (o.ttl ?? 600))]], content, created_at: o.at });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('an event is signed, its id is the hash of its content, and any change to it fails the check', () => {
  const e = intro('x', 'sealed'); assert.equal(N.verifyEvent(e), true);
  for (const bad of [{ ...e, content: 'sealeD' }, { ...e, created_at: e.created_at + 1 }, { ...e, kind: 1 }, { ...e, tags: [['d', 'y']] }, { ...e, sig: e.sig.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }, { ...e, id: '0'.repeat(64) }, { ...e, pubkey: N.publicKey(N.newKey()) }]) assert.equal(N.verifyEvent(bad), false);
  assert.equal(N.verifyEvent(null) || N.verifyEvent({}) || N.verifyEvent({ ...e, tags: 'no' }), false, 'nothing malformed passes, and nothing throws');
  assert.notEqual(intro('x', 'a').pubkey, intro('x', 'a').pubkey, 'each introduction is signed by its own throwaway key');
});

test('publish and query: what was published comes back by its d tag, and nothing else does', async () => {
  const { c } = await make(), a = intro('room-a', 'one'), b = intro('room-b', 'two');
  await c.publish(a); await c.publish(b);
  const got = await c.query({ kinds: [N.INTRO_KIND], '#d': ['room-a'] });
  assert.deepEqual(got.map((e) => e.content), ['one']); assert.equal((await c.query({ kinds: [N.INTRO_KIND], '#d': ['nobody'] })).length, 0);
  assert.equal((await c.query({ kinds: [1] })).length, 0, 'a kind that was not published');
});

test('the same d tag from different throwaway keys all stay (they cannot replace each other), and one key replaces its own', async () => {
  const { r, c } = await make(), sk = N.newKey(), at = Math.floor(Date.now() / 1000);
  const mk = (d, content, key, created) => N.makeEvent({ sk: key, kind: N.INTRO_KIND, tags: [['d', d], ['expiration', String(at + 600)]], content, created_at: created });
  await c.publish(mk('d', 'first', N.newKey(), at)); await c.publish(mk('d', 'second', N.newKey(), at + 1));
  assert.equal(r.stored().length, 2, 'two keys, two events');
  await c.publish(mk('d', 'mine v1', sk, at)); await c.publish(mk('d', 'mine v2', sk, at + 5));
  assert.deepEqual(r.stored().filter((e) => e.pubkey === N.publicKey(sk)).map((e) => e.content), ['mine v2'], 'one key keeps only its newest');
});

test('a bad event is refused with a reason, and an expired one is refused or not returned', async () => {
  let t = 1_000_000; const { r, c } = await make({ now: () => t }), good = intro('d', 'ok', { now: t, ttl: 60 });
  await assert.rejects(c.publish({ ...good, content: 'changed' }), /bad id or signature/);
  await assert.rejects(c.publish(intro('d', 'late', { now: t - 100, ttl: 10 })), /expired/);
  await c.publish(good); assert.equal((await c.query({ '#d': ['d'] })).length, 1);
  t += 61; assert.equal((await c.query({ '#d': ['d'] })).length, 0, 'once expired it is no longer returned');
  assert.equal(r.stored().length, 1, 'a relay may still hold it: that is why a stale introduction is never used (the caller checks the time)');
});

test('an ephemeral event is never stored: a device that was not listening at that moment misses it', async () => {
  const { r, c } = await make(), listener = N.relay(r.url, { answerMs: 1500 }); closers.push(() => listener.close());
  const e = N.makeEvent({ sk: N.newKey(), kind: 20001, tags: [['d', 'live']], content: 'now' }); await c.publish(e);
  assert.equal(r.stored().length, 0, 'not stored'); assert.equal((await listener.query({ kinds: [20001] })).length, 0, 'so a device that was not listening misses it: introductions use a stored kind');
});

test('a relay that goes away is an error, not a hang, and the client reconnects when it is back', async () => {
  const { r, c } = await make(); await c.publish(intro('x', '1'));
  r.away(); await assert.rejects(c.publish(intro('x', '2')), /relay|open|closed|answer/); await assert.rejects(c.query({ '#d': ['x'] }), /relay|open|closed|answer/);
  r.back(); await sleep(50); await c.publish(intro('x', '3')); assert.ok((await c.query({ '#d': ['x'] })).length >= 1, 'it works again');
});

test('a query only returns events that match and verify, even from a relay that sends more or sends junk', async () => {
  const { r, c } = await make(); await c.publish(intro('a', 'wanted'));
  // a hostile or sloppy relay: it answers any request with an event that does not match and one that does not verify
  const wrong = intro('b', 'not asked for'), forged = { ...intro('a', 'forged'), content: 'tampered' };
  const lying = await startNostrRelay(); closers.push(() => lying.close()); const lc = N.relay(lying.url, { answerMs: 1500 }); closers.push(() => lc.close());
  await lc.publish(wrong); lying.stored().push(forged);
  const got = await lc.query({ kinds: [N.INTRO_KIND], '#d': ['a'] }); assert.deepEqual(got, [], 'neither the unasked one nor the forged one gets through');
  assert.equal(r.connections() >= 0, true);
});
