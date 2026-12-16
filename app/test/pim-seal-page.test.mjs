// How the page uses the mail key (people.js, with pim-seal.mjs): what carries mail is written sealed and read open, the rest is written as before, and a device that lacks the
// key says so and writes nothing. Stand-ins for the page's own functions, as in device-mine-page.test.mjs; the real sealing is tested in pim-seal.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'people.js'), 'utf8');

function page({ seal = null, mirror = false } = {}) {
  const plain = [], sealed = [], alerts = [], rendered = { n: 0 };
  const S = seal && { isSealedOp: (op) => op === 'mail-out+' || op === 'cal+', put: async (e, op, body) => { if (seal.lacks) throw Object.assign(new Error('no key'), { code: 'NO_PIM_KEY' }); sealed.push([op, body]); return { id: 'e1' }; },
    openView: (e, L) => L, version: () => 0, generation: () => ({ kid: 'k', n: 1 }), holdsKey: () => !seal.lacks, prime: async () => false, maintain: async () => ({ made: 0, wrapped: 0 }), ...seal.extra };
  const window = { addEventListener() {}, PIM_SEAL: S || undefined, PIM_TRUST: { helpersOf: () => [], trustOf: () => null } }; window.parent = window;
  const ctx = vm.createContext({
    console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, PIM_TRUST: window.PIM_TRUST, addEventListener() {}, removeEventListener() {}, window, LOG: [], D: {}, U: {}, location: {}, navigator: {},
    document: { getElementById: () => null }, confirm: () => true, alert: (t) => alerts.push(t), UNSAVED: false, SEEDING: false, keepNow: async () => true,
    ENGINE: { role: 'founder', mirror, view: () => [], members: () => [], audience: () => 'me', people: () => [] }, appendQ: async (op, body) => { plain.push([op, body]); return { id: 'p1' }; },
    refreshLog() {}, fold: () => ({}), render: () => { rendered.n++; }, bottomSheet() {}, esc: (x) => String(x), ic: () => '', say() {}, closeM() {}, snack() {}, uid: () => 'x', focusId() {},
  });
  window.PIM_SEAL = S || undefined; if (S) ctx.PIM_SEAL = S;
  vm.runInContext(source, ctx);
  return { ctx, plain, sealed, alerts, rendered, run: (code) => vm.runInContext(code, ctx) };
}

test('1. what carries mail is written through the key, and the rest as before', async () => {
  const p = page({ seal: {} });
  await p.run("pimPut('mail-out+', { id: 'o1', to: ['a@b.org'] })"); await p.run("pimPut('tb+', { id: 't' })");
  assert.deepEqual(p.sealed.map((x) => x[0]), ['mail-out+']); assert.deepEqual(p.plain.map((x) => x[0]), ['tb+']);
  await p.run("pimAct('cal+', { id: 'c1' })"); assert.deepEqual(p.sealed.map((x) => x[0]), ['mail-out+', 'cal+']); assert.ok(p.rendered.n >= 1, 'and the screen is drawn again');
});

test('2. a space that has no key written to it works as it always did', async () => {
  const p = page({ seal: null });
  await p.run("pimPut('mail-out+', { id: 'o1' })");
  assert.deepEqual(p.plain.map((x) => x[0]), ['mail-out+']);
});

test('3. a device without the key says so, writes nothing, and the page goes on', async () => {
  const p = page({ seal: { lacks: true } });
  const r = await p.run("pimPut('mail-out+', { id: 'o1' })");
  assert.deepEqual([p.sealed, p.plain], [[], []]); assert.match(p.alerts[0], /does not have the key to your mail/); assert.equal(r.id, null);
});

test('4. a mirror is told it is one, by the page\'s own words, and writes nothing sealed', async () => {
  const p = page({ seal: {}, mirror: true });
  await p.run("pimPut('mail-out+', { id: 'o1' })");
  assert.deepEqual(p.sealed, []); assert.deepEqual(p.plain.map((x) => x[0]), ['mail-out+'], 'appendQ says it is a mirror and refuses');
});
