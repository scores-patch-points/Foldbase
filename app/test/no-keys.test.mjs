// A READER WITH NO KEYS. Assume capture: whoever runs a place, or copies it, holds every object in it. This hands a reader everything two places of one space hold, gives it no key, and writes down
// what it learns. LEARNED below is that list as of the last change. The test fails if the reader learns anything that is not on it; when a change takes something off, take it off the list in the
// same commit, so it cannot come back unseen.
// What it is not: a proof that nothing else can be learned. It looks for what is named in `read` (a floor on what a watcher gets), over one generated space, and it does not look at time: when an
// object arrived, how often a device talks and from where (tools/netsim/join-attack.mjs measures the first two).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { BUCKETS } from '../commons-cover.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const td = new TextDecoder(), te = new TextEncoder();
const hexOf = (b) => Buffer.from(b).toString('hex');

/** how a name is built, with what varies taken out: the letters before its first slash, and whether the rest is 64 hex, base64url, or something a person could read */
function formOf(name) {
  const at = name.indexOf('/'); if (at < 0) return name;
  const rest = name.slice(at + 1), all = (chars) => [...rest].every((c) => chars.includes(c));
  const kind = rest.length === 64 && all('0123456789abcdef') ? '<64 hex>' : all('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_') ? '<sealed>' : '<readable>';
  return `${name.slice(0, at)}/${kind}`;
}
const WINDOW = 8;   // bytes that must agree to count as shared: two random objects agree on eight bytes once in 2^64
const DEEP = 160;   // how far into an object shared bytes are looked for
/** the stretches of an object's first bytes that it has in common with at least one other object: [{ from, to, values }], `values` how many different things stand there */
function sharedStretches(objects) {
  const marked = new Set();
  for (let o = 0; o + WINDOW <= DEEP; o++) {
    const seen = new Map(); let n = 0, shared = 0;
    for (const b of objects) { if (b.length < o + WINDOW) continue; n++; const k = hexOf(b.subarray(o, o + WINDOW)); seen.set(k, (seen.get(k) || 0) + 1); }
    for (const c of seen.values()) if (c > 1) shared += c;
    if (n > 3 && shared * 2 >= n) for (let i = o; i < o + WINDOW; i++) marked.add(i);
  }
  const out = []; let from = null;
  for (let i = 0; i <= DEEP; i++) {
    if (marked.has(i) && from === null) from = i;
    else if (!marked.has(i) && from !== null) { out.push({ from, to: i }); from = null; }
  }
  return out.map((s) => ({ ...s, values: new Set(objects.filter((b) => b.length >= s.to).map((b) => hexOf(b.subarray(s.from, s.to)))) }));
}
const printable = (b) => [...b].every((x) => x >= 0x20 && x < 0x7f);
const contains = (hay, needle) => Buffer.from(hay.buffer, hay.byteOffset, hay.byteLength).includes(Buffer.from(needle));

/**
 * `places`: [Map name -> bytes, ...], everything each place holds. `known`: what a watcher might already know and go looking for: words it suspects were written, and hashes of files it has a
 * copy of. Returns the sorted list of what was learned, in words. No key goes in.
 */
function read(places, known = { words: [], hashes: [] }) {
  const out = new Set();
  for (const place of places) {
    const objects = [...place.values()], names = [...place.keys()];
    if (names.length) out.add('how many objects a place holds');
    for (const n of names) out.add(`what an object is for, from its name: ${formOf(n)}`);
    // a marker or a label: bytes many objects begin with or have at one place
    const stretches = sharedStretches(objects);
    for (const s of stretches) {
      const head = objects.find((b) => b.length >= s.from + 4).subarray(s.from, s.from + 4);
      if (s.from === 0 && printable(head)) out.add(`a marker in the clear at the front of objects: ${td.decode(head)}`);
      out.add(`objects sort into groups by the bytes at ${s.from} to ${s.to}: ${s.values.size} groups (one for each key era, and one for each file in each era)`);
    }
    // sizes
    if (objects.length) out.add(objects.every((b) => BUCKETS.includes(b.length)) ? 'which rung of the size ladder an object is on' : 'the exact size of an object');
    for (const w of known.words) { const needle = te.encode(w); if (objects.some((b) => contains(b, needle)) || names.some((n) => n.includes(w))) out.add(`a word that was written: ${w}`); }
    for (const h of known.hashes) { if (names.some((n) => n.includes(h)) || objects.some((b) => contains(b, te.encode(h)) || contains(b, Buffer.from(h, 'hex')))) out.add('that a file it has a copy of is here'); }
  }
  for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) {
    const a = places[i], b = places[j];
    const names = [...a.keys()].filter((n) => b.has(n));
    for (const n of names) out.add(`two places hold one name: ${formOf(n)}`);
    const bytes = new Set([...a.values()].map((x) => hexOf(x)));
    if ([...b.values()].some((x) => bytes.has(hexOf(x)))) out.add('two places hold the same bytes');
    const sa = sharedStretches([...a.values()]), sb = sharedStretches([...b.values()]);
    for (const x of sa) for (const y of sb) if (x.from === y.from && [...x.values].some((v) => y.values.has(v))) out.add(`two places carry the same bytes at ${x.from} to ${x.to} (a key era, or one file, joins them)`);
    const sizes = (m) => [...m.values()].map((x) => x.length).filter((n) => !BUCKETS.includes(n)).sort((p, q) => p - q);
    const left = sizes(b), mine = sizes(a); let same = 0;
    for (const n of mine) { const k = left.indexOf(n); if (k >= 0) { left.splice(k, 1); same++; } }
    if (mine.length && same * 2 >= mine.length) out.add('two places hold objects of the same exact sizes');
  }
  return [...out].sort();
}

// ---- the space it is shown: two places, a table with rows, a file, a message that can be deleted, and a key change half way ------------------------------------------------------------------
function place(extra = {}) {
  const store = new Map();
  return { store, ...extra,
    list: async () => [...store.keys()], get: async (n) => store.get(n) || null,
    putNew: async (n, b) => { if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, Uint8Array.from(b)); },
    del: async (n) => { store.delete(n); },
  };
}
const WORDS = ['Payroll', 'quarterly-figures', 'pension shortfall'];
async function captured({ veil }) {
  const drive = place(), mail = place({ account: async () => 'someone@example.invalid' }), adapters = { gdrive: () => drive, jmap: () => mail };
  const A = await openSpace({ name: 'Payroll', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, adapters, veil });
  const file = new Uint8Array(5000).map((_, i) => (i * 7) & 255);
  try {
    await A.addRoute('gdrive:one'); await A.addRoute('jmap:two');
    const write = async (from, to) => {
      for (let i = from; i < to; i++) {
        A.append('ws+', { id: `w${i}`, name: `${WORDS[i % WORDS.length]} ${'x'.repeat(40 * i)}` });
        await A.settle(); await A.syncOnce();
      }
    };
    await write(0, 12);
    A.blobs.put(sha(file), file, 'application/octet-stream');
    A.append('file+', { ws: 'w0', hash: sha(file), name: 'quarterly-figures.bin', size: file.length, type: 'application/octet-stream', at: 'now' });
    const part = await A.putSealed(te.encode('pension shortfall')); A.append('mail+', { id: 'm1', subj: 'Payroll', part });
    await A.settle(); await A.syncOnce();
    const before = A.keyRing().current;
    await A.rotateKeys();   // a new key: what is written from here on is another era's
    assert.notEqual(A.keyRing().current, before);
    await write(12, 24);
    await A.settle(); await A.syncOnce();
  } finally { A.close(); }
  return { places: [drive.store, mail.store], known: { words: WORDS, hashes: [sha(file)] } };
}

const LEARNED = {
  'as built': [
    'how many objects a place holds',
    'objects sort into groups by the bytes at 0 to 20: 6 groups (one for each key era, and one for each file in each era)',
    'the exact size of an object',
    'two places carry the same bytes at 0 to 20 (a key era, or one file, joins them)',
    'two places hold objects of the same exact sizes',
    'a marker in the clear at the front of objects: FBE2',
    'what an object is for, from its name: b1/<sealed>',
    'what an object is for, from its name: blob/<64 hex>',
    'what an object is for, from its name: key/<64 hex>',
    'what an object is for, from its name: s1/<sealed>',
  ],
  'with the veil on': [
    'how many objects a place holds',
    'objects sort into groups by the bytes at 0 to 20: 6 groups (one for each key era, and one for each file in each era)',
    'two places carry the same bytes at 0 to 20 (a key era, or one file, joins them)',
    'which rung of the size ladder an object is on',
    'a marker in the clear at the front of objects: FBE2',
    'what an object is for, from its name: b1/<sealed>',
    'what an object is for, from its name: blob/<64 hex>',
    'what an object is for, from its name: key/<64 hex>',
    'what an object is for, from its name: s1/<sealed>',
  ],
};

for (const [which, veil] of [['as built', false], ['with the veil on', true]]) {
  test(`a reader with everything two places hold and no keys learns nothing that is not on the list (${which})`, async () => {
    const { places, known } = await captured({ veil });
    assert.ok(places.every((p) => p.size > 20), `both places hold a real space (${places.map((p) => p.size).join(', ')} objects)`);
    const learned = read(places, known), list = LEARNED[which];
    const gone = list.filter((x) => !learned.includes(x));
    for (const x of gone) console.log(`# no longer learned (${which}), take it off the list: ${x}`);
    assert.deepEqual(learned.filter((x) => !list.includes(x)), [], `the reader learned something new (${which}). If that is meant, it goes on LEARNED and the commit says why; if not, it is a leak.`);
    assert.deepEqual(gone, [], `the list is longer than the truth (${which}): take these off, so they cannot come back unseen`);
  });
}

// the reader must find what is there, or its silence means nothing
test('control: it finds a marker, an id that sorts objects and joins places, a shared name, shared bytes, a readable name, a written word and a known file', () => {
  const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)), ids = [rnd(16), rnd(16)];
  const obj = (i) => Uint8Array.from([...te.encode('LEAK'), ...ids[i % 2], ...rnd(300 + i)]);
  const a = new Map(), b = new Map();
  for (let i = 0; i < 24; i++) { a.set(`s1/${hexOf(rnd(20))}`, obj(i)); b.set(`s1/${hexOf(rnd(20))}`, obj(i)); }
  const twin = Uint8Array.from([...obj(0), ...te.encode('Payroll')]);
  a.set(`blob/${'ab'.repeat(32)}`, twin); b.set(`blob/${'ab'.repeat(32)}`, twin);
  a.set('docs/budget 2026.txt', obj(1));
  const got = read([a, b], { words: ['Payroll'], hashes: ['ab'.repeat(32)] });
  for (const want of ['a marker in the clear at the front of objects: LEAK', 'objects sort into groups by the bytes at 0 to 20: 2 groups (one for each key era, and one for each file in each era)', 'two places carry the same bytes at 0 to 20 (a key era, or one file, joins them)',
    'two places hold one name: blob/<64 hex>', 'two places hold the same bytes', 'what an object is for, from its name: docs/<readable>', 'a word that was written: Payroll', 'that a file it has a copy of is here']) assert.ok(got.includes(want), `it did not learn: ${want}\n${got.join('\n')}`);
});

test('control: from objects that are only random bytes under random names it learns how many there are, how big, and nothing about any key', () => {
  const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const p = () => new Map(Array.from({ length: 40 }, (_, i) => [`s1/${hexOf(rnd(20))}`, rnd(400 + i * 13)]));
  assert.deepEqual(read([p(), p()]).filter((x) => !x.startsWith('two places hold objects of the same exact sizes')), ['how many objects a place holds', 'the exact size of an object', 'what an object is for, from its name: s1/<sealed>']);
});
