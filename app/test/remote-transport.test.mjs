// Control with fallback, falsified: direct-first, relay-second, host drains its inbox. A dead peer link degrades to the relay,
// a dead relay degrades to an error the viewer retries — control never silently vanishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputName, parseInputName, sendAction, drainInputs } from '../remote-transport.mjs';
import { action, unpack } from '../remote-input.mjs';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const mockRelay = () => {
  const m = new Map();
  return { store: m, putNew: async (n, b) => { m.set(n, b); return { ok: true }; }, get: async (n) => { const b = m.get(n); if (!b) throw new Error('gone'); return b; }, list: async () => [...m.keys()] };
};

test('1. names round-trip; malformed are null', () => {
  assert.equal(inputName('host1', 4), 'input/host1/4');
  assert.deepEqual(parseInputName('input/host1/4'), { hostDevice: 'host1', seq: 4 });
  assert.equal(inputName('', 1), null); assert.equal(inputName('h', -1), null); assert.equal(parseInputName('screen/h/1'), null);
});

test('2. direct up: goes direct, relay untouched. direct down: goes relay under input/<host>/<seq>. both down: throws.', async () => {
  const relay = mockRelay();
  const sent = [];
  const direct = { send: async (t) => { sent.push(t); } };
  const act = action('tap', { x: 1, y: 2 });
  assert.deepEqual((await sendAction(direct, relay, 'host1', act, 7)).via, 'direct');
  assert.equal(relay.store.size, 0, 'relay untouched when direct works');
  assert.equal(unpack(sent[0])[0].x, 1);
  const dead = { send: async () => { throw new Error('link down'); } };
  const r = await sendAction(dead, relay, 'host1', act, 7);
  assert.equal(r.via, 'relay'); assert.equal(r.name, 'input/host1/7');
  assert.equal(unpack(dec(relay.store.get('input/host1/7')))[0].x, 1);
  await assert.rejects(() => sendAction(dead, { putNew: async () => { throw new Error('relay down'); } }, 'host1', act, 8), /relay down/);
  await assert.rejects(() => sendAction(dead, null, 'host1', act, 8), /no-route/);
  await assert.rejects(() => sendAction(null, relay, '', act, 8), /no-route/);
});

test('3. host drains newer-only, oldest-first, skips corrupt entries but advances past them; dead relay is empty, not a throw', async () => {
  const relay = mockRelay();
  relay.store.set('input/h1/1', enc(JSON.stringify([action('tap', { x: 1, y: 1 })])));
  relay.store.set('input/h1/2', enc(JSON.stringify([action('type', { text: 'hi' })])));
  relay.store.set('input/h1/3', enc('not-json{{{'));
  relay.store.set('input/other/9', enc(JSON.stringify([action('tap', { x: 9, y: 9 })])));
  const d = await drainInputs(relay, 'h1', -1);
  assert.equal(d.actions.length, 2); assert.equal(d.actions[0].kind, 'tap'); assert.equal(d.actions[1].text, 'hi');
  assert.equal(d.nextSeq, 3, 'cursor advances past the corrupt entry');
  const d2 = await drainInputs(relay, 'h1', d.nextSeq);
  assert.deepEqual([d2.actions.length, d2.nextSeq], [0, 3], 'nothing newer: empty, cursor holds');
  const dead = await drainInputs({ list: async () => { throw new Error('down'); } }, 'h1', 5);
  assert.deepEqual(dead, { actions: [], nextSeq: 5 });
});
