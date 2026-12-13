// Remote input, falsified without a browser: actions validate, apply to a mock page, pack/unpack for the wire, and cannot carry credentials.
// The security property: there is no field for a secret, so even a malicious viewer cannot smuggle one through — the shape forbids it, not a policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { action, applyAction, pack, unpack, KINDS } from '../remote-input.mjs';

const mockPage = () => ({ tapped: [], scrolled: { x: 0, y: 0 }, typed: '', keys: [], tap(x, y) { this.tapped.push([x, y]); }, scroll(dx, dy) { this.scrolled.x += dx; this.scrolled.y += dy; }, type(t) { this.typed += t; }, key(k) { this.keys.push(k); } });

test('1. actions validate: good ones pass, malformed are null not throws, nothing carries a credential field', () => {
  assert.deepEqual(action('tap', { x: 10, y: 20, at: 1 }), { kind: 'tap', x: 10, y: 20, at: 1 });
  assert.deepEqual(action('scroll', { dx: 0, dy: -100 }), { kind: 'scroll', dx: 0, dy: -100, at: 0 });
  assert.deepEqual(action('type', { text: 'hi' }).text, 'hi');
  assert.equal(action('tap', { x: 'left' }), null);
  assert.equal(action('tap', {}), null);
  assert.equal(action('key', {}), null);
  assert.equal(action('bogus', {}), null);
  assert.equal(action(null), null);
  const smuggled = action('type', { text: 'x', token: 'secret-token-abc', cookie: 'sess=123', password: 'hunter2' });
  assert.deepEqual(Object.keys(smuggled || {}).sort(), ['at', 'kind', 'text'], 'extra fields are dropped, not carried');
});

test('2. apply drives a page (mock here, DOM adapter there); unknown kinds and broken pages do not throw', async () => {
  const p = mockPage();
  assert.deepEqual(await applyAction(p, action('tap', { x: 5, y: 6 })), { ok: true, kind: 'tap' });
  assert.deepEqual(await applyAction(p, action('scroll', { dx: 0, dy: 10 })), { ok: true, kind: 'scroll' });
  assert.deepEqual(await applyAction(p, action('type', { text: 'ab' })), { ok: true, kind: 'type' });
  assert.deepEqual(await applyAction(p, action('key', { key: 'Enter' })), { ok: true, kind: 'key' });
  assert.deepEqual([p.tapped, p.scrolled, p.typed, p.keys], [[[5, 6]], { x: 0, y: 10 }, 'ab', ['Enter']]);
  assert.deepEqual((await applyAction({}, { kind: 'tap', x: 1, y: 1 })).ok, false);
  assert.deepEqual((await applyAction(p, null)).ok, false);
  assert.deepEqual((await applyAction(p, { kind: 'tap' })).ok, false, 'malformed action object (not via action()) is refused');
});

test('3. pack/unpack round-trips for the wire, and rejects junk without throwing', () => {
  const acts = [action('tap', { x: 1, y: 2, at: 3 }), action('type', { text: 'z' })];
  const back = unpack(pack(acts));
  assert.equal(back.length, 2); assert.equal(back[0].kind, 'tap'); assert.equal(back[1].text, 'z');
  assert.deepEqual(unpack('not json{{'), []);
  assert.deepEqual(unpack('{"kind":"tap"}'), [], 'single object, not array: refused');
  assert.deepEqual(unpack(JSON.stringify([{ kind: 'tap', x: 1, y: 2 }, { kind: 'bogus' }])).length, 1, 'bad entries dropped, good ones kept');
});

test('4. no credential can cross, even adversarially: search the wire form for planted secrets', () => {
  const secrets = ['sess=abc123', 'Bearer xyz', 'hunter2', 'sk-live-1', 'AKIAIOSFODNN7EXAMPLE'];
  const acts = [action('tap', { x: 1, y: 2 }), action('type', { text: 'hello' }), action('key', { key: 'Enter' })];
  const wire = pack(acts);
  for (const s of secrets) assert.equal(wire.includes(s), false, `wire form must not contain planted secret (checked ${s.slice(0, 8)}...)`);
  const smuggled = [{ kind: 'tap', x: 1, y: 2, token: secrets[0], cookie: secrets[1] }, { kind: 'type', text: 'x', password: secrets[2] }];
  const cleaned = unpack(JSON.stringify(smuggled));
  const wire2 = JSON.stringify(cleaned);
  for (const s of secrets) assert.equal(wire2.includes(s), false, 'smuggled fields do not survive pack/unpack');
});
