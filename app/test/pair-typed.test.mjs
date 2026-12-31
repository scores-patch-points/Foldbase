// add a device by a code typed one way (keys/ins-figure/pair-typed.mjs): over a real relay
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startRelay } from '../relay.mjs';
import { makeRecord, answer } from '../keys/ins-figure/merge-auth.mjs';
import { mergeOf } from '../keys/ins-pattern/keylogin.mjs';
import { arrive, welcome, newSecret, marksOf } from '../keys/ins-figure/pair-typed.mjs';

const LINK = 'eodb-join:2:' + 'A'.repeat(1500), held = [{ id: 'one' }, { id: 'two' }];
const KEY = await mergeOf(new Uint8Array(32).fill(7)), STRANGER = await mergeOf(new Uint8Array(32).fill(8));
/** the same relay, over a line on which each message it gives takes `ms` to arrive */
async function slowly(relay, ms) {
  const s = http.createServer(async (q, a) => {
    const parts = []; for await (const c of q) parts.push(c); const r = await fetch(relay.url + q.url, { method: q.method, headers: Object.fromEntries(Object.entries(q.headers).filter(([k]) => k.startsWith('x-') || k === 'content-type')), ...(parts.length ? { body: Buffer.concat(parts) } : {}) }), body = Buffer.from(await r.arrayBuffer());
    if (q.method === 'GET' && r.ok) await new Promise((ok) => setTimeout(ok, ms)); if (a.destroyed) return; a.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => k.startsWith('x-')))); a.end(body);
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); return { url: `http://127.0.0.1:${s.address().port}`, close: async () => { s.closeAllConnections(); await new Promise((ok) => s.close(ok)); await relay.close(); } };
}
async function meet({ slow = 0, type = (f) => f, join = async () => held, want = held, words = ['nine patient otters'], tries = 10 } = {}) {
  const real = await startRelay({ port: 0 }), relay = slow ? await slowly(real, slow) : real, secret = newSecret(); const record = await makeRecord('nine patient otters'), typedThere = [...words]; let passed = 0, asked = 0, joined = null, show;
  const shown = new Promise((r) => { show = r; }), o = { lookMs: 30, waitMs: 20_000 };
  try {
    const phone = arrive(secret, [relay.url], { ...o, show, login: async () => typedThere.shift() || null, join: async (l, whole) => { joined = l; return join(l, whole); } }).then(() => 'in', (e) => e.code);
    const mine = await welcome(secret, [relay.url], { ...o, typed: async () => type(await shown), login: { answer: async (m, at, id) => (id && id !== KEY.id ? { unknown: true, left: tries } : tries-- > 0 ? { ...await answer(id ? await makeRecord(KEY.password) : record, m, at), left: tries } : null), passed: async () => { passed++; } }, way: async () => { asked++; return LINK; }, want: await marksOf(want) }).catch((e) => e.code);
    return { mine, phone: await phone, asked, joined, passed };
  } finally { await relay.close(); }
}
test('the right code: the way in arrives, and mine hears that it worked', async () => {
  const r = await meet();
  assert.deepEqual(r.mine, { ok: true, records: 2, missing: 0 }); assert.equal(r.phone, 'in'); assert.equal(r.joined, LINK);
});
test('the new device is told what there is to bring: it knows when all of it is here, and when some is not', async () => {
  const many = Array.from({ length: 6000 }, (_, i) => ({ id: `r${i}` })), said = [];
  const r = await meet({ want: many, join: async (l, whole) => { said.push(await whole(many.slice(1)), await whole([...many, { id: 'its own' }])); return many; } });
  assert.deepEqual(said, [false, true]); assert.deepEqual(r.mine, { ok: true, records: 6000, missing: 0 });
  const short = await meet({ want: many, join: async () => many.slice(7) }); assert.deepEqual(short.mine, { ok: false, records: 6000, missing: 7 });
  const none = await meet({ want: [], join: async (l, whole) => { said.push(whole); return []; } }); assert.equal(said.at(-1), null); assert.equal(none.mine.ok, true);
});
test('a slow line loses no message: the relay gives each one only once', { timeout: 90_000 }, async () => {
  const r = await meet({ slow: 3400 });   // longer than one look is waited for
  assert.deepEqual(r.mine, { ok: true, records: 2, missing: 0 }); assert.equal(r.phone, 'in');
});
test('a wrong code: the way in is never made, and both say so', async () => {
  const r = await meet({ type: (f) => String((Number(f) + 1) % 1000000).padStart(6, '0') });
  assert.equal(r.mine, 'WRONG'); assert.equal(r.phone, 'WRONG'); assert.equal(r.asked, 0); assert.equal(r.joined, null);
});
test('a join that fails, or comes up short, is not called a success', async () => {
  const a = await meet({ join: async () => { throw new Error('no room'); } });
  assert.deepEqual(a.mine, { ok: false, why: 'no room' });
  const b = await meet({ join: async () => held.slice(0, 1) });
  assert.deepEqual(b.mine, { ok: false, records: 2, missing: 1 });
});
test('the right figures and the wrong password: nothing is sent; the right one after it is let in', async () => {
  const no = await meet({ words: ['nine patient otter'] }); assert.equal(no.mine, 'LOGIN'); assert.equal(no.phone, 'GONE'); assert.equal(no.asked, 0); assert.equal(no.joined, null); assert.equal(no.passed, 0);
  const yes = await meet({ words: ['nine patient otter', 'nine patient otters'] }); assert.equal(yes.mine.ok, true); assert.equal(yes.phone, 'in'); assert.equal(yes.passed, 1);
});
test('no password typed: no figures, and nothing begins', async () => { const relay = await startRelay({ port: 0 }); let shown = false; try { await assert.rejects(arrive(newSecret(), [relay.url], { login: async () => null, show: () => { shown = true; } }), { code: 'GONE' }); assert.equal(shown, false); } finally { await relay.close(); } });
test('no tries left: the right password is not let in either', async () => { const r = await meet({ tries: 0 }); assert.equal(r.mine, 'TOO_MANY'); assert.equal(r.phone, 'TOO_MANY'); assert.equal(r.asked, 0); });
test('a passkey signs in where it is known; one that is not, or one that only claims the name, gets nothing', async () => {
  const yes = await meet({ words: [KEY] }); assert.equal(yes.mine.ok, true); assert.equal(yes.phone, 'in');
  const no = await meet({ words: [STRANGER] }); assert.equal(no.mine, 'LOGIN'); assert.equal(no.asked, 0); assert.equal(no.joined, null);
  const lie = await meet({ words: [{ ...STRANGER, id: KEY.id }] }); assert.equal(lie.mine, 'LOGIN'); assert.equal(lie.asked, 0);
  const then = await meet({ words: [STRANGER, 'nine patient otters'] }); assert.equal(then.mine.ok, true);
});
test('a new device that went away after showing its figures: mine says so soon, not after the long wait', async () => {
  const relay = await startRelay({ port: 0 }), secret = newSecret(); let gone = false, show; const shown = new Promise((r) => { show = r; });
  try {
    const phone = arrive(secret, [relay.url], { lookMs: 30, stopped: () => gone, login: async () => 'nine patient otters', join: async () => held, show: (f) => { gone = true; show(f); } }).catch((e) => e.code), t = Date.now();
    await assert.rejects(welcome(secret, [relay.url], { lookMs: 30, soonMs: 400, typed: async () => shown, login: {}, way: async () => LINK, want: held }), { code: 'LEFT' });
    assert.ok(Date.now() - t < 15_000); assert.equal(await phone, 'GONE');
  } finally { await relay.close(); }
});
