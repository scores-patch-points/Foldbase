// The password check between two of a person's devices (keys/ins-figure/merge-auth.mjs): OPAQUE and X-Wing together, tied to one link and its two devices.
// What would show it wrong: a wrong password, or a message changed, replayed or carried over from another link, ending in the same key on both sides; or the password in anything sent or kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import * as M from '../keys/ins-figure/merge-auth.mjs';

const PW = 'made up words here', here = new URL('..', import.meta.url);
const ctx = (over = {}) => ({ link: 'a'.repeat(64), asker: 'b'.repeat(64), keeper: 'c'.repeat(64), ...over });
const record = await M.makeRecord(PW);
const run = async (pw, { at = ctx(), theirs = at, ask = (m) => m, answer = (m) => m, proof = (m) => m } = {}) => {
  const a = await M.ask(pw, at), k = await M.answer(record, ask(a.msg), theirs), p = await M.prove(a, answer(k.msg)); if (!p) return { wrong: true };
  return { asker: p.key, keeper: await M.accept(k, proof(p.msg)), said: [a.msg, k.msg, p.msg] };
};

test('the vendored files are the ones listed', () => {
  for (const l of fs.readFileSync(new URL('vendor/opaque/VENDOR.sha256', here), 'utf8').trim().split('\n')) { const [h, f] = l.split('  '); assert.equal(createHash('sha256').update(fs.readFileSync(new URL('vendor/opaque/' + f, here))).digest('hex'), h, f); }
});
test('the right password gives both sides one key, a new one each time', async () => {
  const x = await run(PW), y = await run(PW); assert.match(x.asker, /^[0-9a-f]{64}$/); assert.equal(x.asker, x.keeper); assert.notEqual(x.asker, y.asker);
});
test('a wrong password ends with no key, and the asker is told', async () => { assert.equal((await run('made up words there')).wrong, true); });
test('the same password typed on a keyboard that composes letters differently is the same', async () => {
  const r = await M.makeRecord('caf\u00e9 caf\u00e9 caf\u00e9'), a = await M.ask('cafe\u0301 cafe\u0301 cafe\u0301', ctx()), k = await M.answer(r, a.msg, ctx()), p = await M.prove(a, k.msg); assert.equal(p.key, await M.accept(k, p.msg));
});
test('nothing said or kept holds the password', async () => { const x = await run(PW); assert.ok(!JSON.stringify([x.said, record]).includes(PW)); });
test('a short password is refused when it is made', async () => { await assert.rejects(M.makeRecord('short'), /10/); });
test('a relay in the middle: another link, or another device on either side, gives no key', async () => {
  for (const over of [{ link: 'd'.repeat(64) }, { asker: 'd'.repeat(64) }, { keeper: 'd'.repeat(64) }]) await assert.rejects(run(PW, { theirs: ctx(over) }), /not/, JSON.stringify(over));
});
test('anything changed on the way gives no key', async () => {
  const other = await M.ask(PW, ctx());
  await assert.rejects(run(PW, { ask: (m) => ({ ...m, box: other.msg.box }) }));
  const k2 = await M.answer(record, other.msg, ctx());
  await assert.rejects(run(PW, { answer: (m) => ({ ...m, wrap: k2.msg.wrap }) }));
  await assert.rejects(run(PW, { proof: (m) => ({ ...m, mac: '0'.repeat(64) }) }));
});
test('a proof played again to a second answer gives no key', async () => {
  const x = await run(PW), k = await M.answer(record, x.said[0], ctx()); await assert.rejects(M.accept(k, x.said[2]));
});
test('one answer takes one proof', async () => {
  const a = await M.ask(PW, ctx()), k = await M.answer(record, a.msg, ctx()), p = await M.prove(a, k.msg); await M.accept(k, p.msg); await assert.rejects(M.accept(k, p.msg), /once/);
});
test('the number both screens show follows what was asked: the same here and there, different for another device', async () => {
  const a = await M.ask(PW, ctx()), n = await M.matchNumber(a.msg, ctx()); assert.match(n, /^\d{6}$/); assert.equal(n, await M.matchNumber(JSON.parse(JSON.stringify(a.msg)), ctx())); assert.notEqual(n, await M.matchNumber(a.msg, ctx({ asker: 'e'.repeat(64) })));
});
test('what is sealed under the key opens with it, for its purpose only', async () => {
  const { asker } = await run(PW), box = await M.sealWith(asker, 'way', 'hello'); assert.equal(await M.openWith(asker, 'way', box), 'hello'); await assert.rejects(M.openWith(asker, 'other', box)); await assert.rejects(M.openWith('0'.repeat(64), 'way', box));
});
test('the post-quantum secret is in the key: with the right password and another secret there is none', async () => {
  const a = await M.ask(PW, ctx()), k = await M.answer(record, a.msg, ctx()), p = await M.prove(a, k.msg); k.secret = 'ab'.repeat(32); await assert.rejects(M.accept(k, p.msg));
});
