// F2 of PQ-FOLD-2026-12-22.md: history pinned by the tip ids a device recorded, so that rewriting it needs a SHA-256 second preimage and not a forged signature. Written BEFORE the module (red first).
// EXPLORATORY: synthetic entries built with the real core's entryId, one machine, seeded generator. NO SIGNATURE appears anywhere in this file: the forger below is given every ability a quantum forger would
// have over signatures (it can make any entry it likes, valid in every other way) and is still refused. What this does NOT show: that the forger cannot find a hash collision (assumed, SHA-256), or that a device
// recorded the pin before the forger existed (that is the whole requirement, and it is the caller's).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import { pinOf, checkPin, PinError } from '../keys/eva-pattern/pin-head.mjs';

const cells = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../vendor/pharos/cells.json', import.meta.url)), 'utf8'));
core.configure({ cells });
const idOf = (e) => core.entryId(e);
const rngOf = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const cell = cells.cells[0].id;
/** an entry valid in every way the core checks, with the id the core would give it */
const mk = (n, body, of = [], seen = []) => { const e = { v: 1, cell, kind: 'note', addr: `a/${n}`, by: 'dev', at: `2026-12-22T00:00:${String(n % 60).padStart(2, '0')}Z`, of, seen, basis: {}, body }; return { ...e, id: idOf(e) }; };
/** a chain-and-branch log of n entries, each citing one or two earlier ones */
function log(n, rnd, tag = 'x') { const out = []; for (let i = 0; i < n; i++) { const refs = i === 0 ? [] : [...new Set([out[i - 1].id, ...(rnd() < 0.4 ? [out[Math.floor(rnd() * i)].id] : [])])]; out.push(mk(i, { tag, i }, refs.slice(0, 1), refs.slice(1))); } return out; }
/** a PERFECT forger: change entry k's body, then rebuild every entry above it with new ids so every hash and every reference is consistent */
function forge(entries, k) { const redo = new Map(); const out = entries.map((e, i) => { const swap = (id) => redo.get(id) || id; const body = i === k ? { ...e.body, forged: true } : e.body; const rebuilt = i < k ? e : mk(i, body, e.of.map(swap), e.seen.map(swap)); if (i >= k) redo.set(e.id, rebuilt.id); return rebuilt; }); return out; }

test('F2a: an honest history passes its own pin, and the pin is small (its tips and a commitment)', async () => {
  const entries = log(30, rngOf(5)), pin = await pinOf(entries, { idOf });
  assert.ok(pin.tips.length >= 1 && pin.tips.length <= 30); assert.match(pin.commit, /^[0-9a-f]{64}$/);
  const r = await checkPin(pin, entries, { idOf });
  assert.equal(r.ok, true); assert.deepEqual(r.missingTips, []); assert.deepEqual(r.mismatched, []);
});
test('F2b: a perfect forger who rewrites an old entry and rebuilds every hash above it is refused, and its history is internally consistent (so the pin is what caught it)', async () => {
  const entries = log(30, rngOf(6)), pin = await pinOf(entries, { idOf }), forged = forge(entries, 4);
  assert.notDeepEqual(forged.map((e) => e.id), entries.map((e) => e.id));
  const own = await checkPin(await pinOf(forged, { idOf }), forged, { idOf });
  assert.equal(own.ok, true, 'control: the forged log is consistent with ITS OWN pin, so nothing inside it gives it away');
  const r = await checkPin(pin, forged, { idOf });
  assert.equal(r.ok, false); assert.ok(r.missingTips.length >= 1, 'the recorded tips are not in the forged history');
});
test('F2c: dropping the newest entries is refused (a missing pinned tip)', async () => {
  const entries = log(20, rngOf(7)), pin = await pinOf(entries, { idOf });
  const r = await checkPin(pin, entries.slice(0, -3), { idOf });
  assert.equal(r.ok, false); assert.ok(r.missingTips.length >= 1);
});
test('F2d: changing an entry\'s body without rebuilding its id is named as mismatched', async () => {
  const entries = log(15, rngOf(8)), pin = await pinOf(entries, { idOf });
  const bent = entries.map((e, i) => (i === 6 ? { ...e, body: { ...e.body, evil: 1 } } : e));
  const r = await checkPin(pin, bent, { idOf });
  assert.equal(r.ok, false); assert.deepEqual(r.mismatched, [entries[6].id]);
});
test('F2e: new entries on top of the pinned history still pass: a pin covers a prefix, so the future needs its own authentication (stated, not hidden)', async () => {
  const entries = log(15, rngOf(9)), pin = await pinOf(entries, { idOf });
  const more = [...entries, mk(99, { later: true }, [entries.at(-1).id])];
  const r = await checkPin(pin, more, { idOf });
  assert.equal(r.ok, true);
});
test('F2f: complete is the default, so a device holding only part of the ancestry is refused; it can ask for the lax check, which names exactly what it could not verify', async () => {
  const entries = log(20, rngOf(10)), pin = await pinOf(entries, { idOf }), partial = entries.slice(8);
  const strict = await checkPin(pin, partial, { idOf });
  assert.equal(strict.ok, false); assert.ok(strict.unverified.length >= 1);
  const lax = await checkPin(pin, partial, { idOf, complete: false });
  const have = new Set(partial.map((e) => e.id)), expected = [...new Set(partial.flatMap((e) => [...e.of, ...e.seen]).filter((r) => !have.has(r)))].sort();   // worked out here, not by the module
  assert.equal(lax.ok, true); assert.ok(expected.length >= 1); assert.deepEqual(lax.unverified, expected, 'it names exactly what it could not check');
});
test('F2i: keeping the genuine tip and swapping an ancestor for a forged one is caught by the default check (the genuine ancestor is missing), and only named, not refused, by the lax one', async () => {
  const entries = log(12, rngOf(12)), pin = await pinOf(entries, { idOf });
  const swapped = entries.map((e, i) => (i === 3 ? mk(3, { ...e.body, forged: true }, e.of, e.seen) : e));   // same slot, new content, new id; every other entry untouched
  const strict = await checkPin(pin, swapped, { idOf });
  assert.equal(strict.ok, false); assert.ok(strict.unverified.includes(entries[3].id));
  const lax = await checkPin(pin, swapped, { idOf, complete: false });
  assert.equal(lax.ok, true); assert.ok(lax.unverified.includes(entries[3].id), 'the lax check passes but says which genuine entry is absent');
});
test('F2g: a pin whose tips were edited no longer matches its own commitment', async () => {
  const entries = log(10, rngOf(11)), pin = await pinOf(entries, { idOf });
  await assert.rejects(checkPin({ ...pin, tips: [...pin.tips.slice(1)] }, entries, { idOf }), (e) => e instanceof PinError && e.code === 'BAD_PIN');
  await assert.rejects(checkPin({ tips: 'x' }, entries, { idOf }), (e) => e.code === 'BAD_PIN');
});
test('F2h: an entry that names a parent nobody holds, or a duplicate id, is refused when pinning', async () => {
  await assert.rejects(pinOf([mk(1, {}, ['f'.repeat(64)])], { idOf }), (e) => e.code === 'MISSING_PARENT');
  const a = mk(1, {}); await assert.rejects(pinOf([a, a], { idOf }), (e) => e.code === 'DUPLICATE');
  await assert.rejects(pinOf([{ ...mk(1, {}), body: { changed: 1 } }], { idOf }), (e) => e.code === 'MISMATCH');
});
