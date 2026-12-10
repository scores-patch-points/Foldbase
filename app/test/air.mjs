// A stand-in for the phone shell's radio, for tests: phones in one process, speaking the same strings to their hubs as android/ does. Everything that crosses
// "the air" is kept in `heard`, so a test can look at what a listener would have seen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { nearbyHub, memoryBox } from '../nearby.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
// generous, so that a busy machine does not fail a test by being slow; a test about a time limit sets its own
export const TIMES = { helloMs: 20_000, stallMs: 10_000, quietMs: 300 };
export const until = async (cond, what = 'the condition', ms = 30_000) => { const end = Date.now() + ms; while (!await cond()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 10)); } };

export function air() {
  let next = 0; const wires = new Map(), heard = [], spaces = [];
  const end = (n) => { const w = wires.get(n); if (!w) return; wires.delete(n); for (const p of w.ends) queueMicrotask(() => p.hub.heard(`gone ${n}`)); };
  function phone({ times = TIMES, box = memoryBox(), name = 'eodb' } = {}) {
    const p = { name, box, started: 0, commands: [], store: { backend: B.memoryBackend(), blobBackend: B.memoryBackend() } };
    p.hub = nearbyHub({ boxFor: () => box, times });
    p.hub.attach((m) => {
      const nl = m.indexOf('\n'), head = nl < 0 ? m : m.slice(0, nl), [verb, n] = head.split(' ');
      if (verb === 'start') { p.started++; return; }
      p.commands.push(head);
      if (verb === 'drop' || verb === 'refuse') end(Number(n));
      else if (verb === 'send') {
        const w = wires.get(Number(n)); if (!w) return;
        const text = m.slice(nl + 1), to = w.ends.find((x) => x !== p);
        heard.push({ from: p, to, text });
        if (!w.deaf.has(to)) queueMicrotask(() => to.hub.heard(`data ${n}\n${text}`));
      }
    });
    p.open = async (extra = {}) => {
      p.space = await openSpace({ holdEverything: true, name: p.name, ...p.store, cells, autosync: false, retryMs: 20, live: (key, earlier) => p.hub.live(p.name, key, earlier), ...extra });
      spaces.push(p.space);
      return p.space;
    };
    return p;
  }
  /** the two phones find each other. Returns the wire: `end()` takes them out of range, `deafen(p)` stops p hearing without closing anything */
  function meet(a, b) {
    const n = ++next, w = { ends: [a, b], deaf: new Set() };
    wires.set(n, w); a.hub.heard(`open ${n}`); b.hub.heard(`open ${n}`);
    return { n, end: () => end(n), deafen: (p) => w.deaf.add(p), up: () => wires.has(n) };
  }
  return { phone, meet, heard, wires, close: () => { for (const s of spaces) s.close(); for (const n of [...wires.keys()]) end(n); } };
}

export const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];
export const rows = (sp) => sp.view().filter((e) => e.op === 'row+').map((e) => e.body.v.f1).sort();
export const addRow = (sp, id, text) => sp.append('row+', { tb: 't1', id, v: { f1: text } });
export const addFile = (sp, text, name = 'note.txt') => { const bytes = new TextEncoder().encode(text), hash = sha(bytes); sp.blobs.put(hash, bytes, 'text/plain'); sp.append('file+', { hash, name, size: bytes.length, type: 'text/plain' }); return hash; };

/** a founder on one phone, with a link another can join by */
export async function found(phone) {
  const A = await phone.open();
  phone.hub.onPeer(() => { A.syncOnce(); });
  for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: ['nearby:'] });
  await A.settle();
  return { A, link, key: parseJoin(link).key };
}
/** a second phone joins by the link with no other way to reach the founder than being beside it */
export async function join(w, joiner, founder, link) {
  const ready = joiner.hub.whenReady(joiner.name, parseJoin(link).key);
  await until(() => joiner.started, 'the joiner to start its radio');
  const wire = w.meet(founder, joiner);
  if (!await ready) throw new Error('the founder was never found');
  const space = await joiner.open({ join: link });
  joiner.hub.onPeer(() => { space.syncOnce(); });
  return { space, wire };
}
/** run both sides' passes until neither has anything more to move */
export async function settle(...spaces) { for (let i = 0; i < 3; i++) for (const s of spaces) { await s.settle(); await s.syncOnce(); } }
