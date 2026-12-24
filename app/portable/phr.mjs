// phr.mjs: a space as one portable .phr file. It is an ordinary pharos stream ('PHR1' records, core.mjs), and what its entries carry is what a
// .foldbase file holds (space-file.mjs): the sealed objects, by name. Nothing is sealed or checked here; the engine does both, as for any file.
//
// The first record says which format this is and which reader it needs. It is not sealed and not trusted: it can only make a reader refuse, and
// what it says is shown as text. Nothing in a .phr is ever run.
import * as core from '../vendor/pharos/core.mjs';
import { readSpaceFile, writeSpaceFile } from '../space-file.mjs';

export const EXTENSION = '.phr';
export const FORMAT = 1;   // what this app writes, and the newest it reads
const CELL = 'INS·Figure';
const b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 32766) t += btoa(String.fromCharCode.apply(null, u.subarray(i, i + 32766))); return t; };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bad = (code, why) => Object.assign(new Error(why), { code });

/** a sealed space file (a Blob) -> the bytes of a .phr. `by` is the app version that saved it */
export async function toPhr(sealed, { by = '', saved = new Date().toISOString() } = {}) {
  const file = await readSpaceFile(sealed);
  const h = core.open('phr', { writer: 'file', store: core.memoryStore() });
  for (const kind of ['phr-header', 'phr-object', 'phr-end']) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell: CELL } });
  const put = (kind, addr, body) => core.weave(h, { cell: CELL, kind, addr, body });
  put('phr-header', 'header', { format: FORMAT, reads: 1, by: String(by).slice(0, 64), saved });
  for (const name of [...file.names, '@list', '@link']) { const bytes = await file.carrier.get(name); if (bytes) put('phr-object', name, { b: b64(bytes) }); }
  put('phr-end', 'end', { objects: core.entries(h).filter((e) => e.kind === 'phr-object').length });
  return core.recordBytes(core.entries(h));
}

/** the bytes of a .phr -> { sealed (a Blob the engine reads), format, by, saved } or an error that says why not */
export async function fromPhr(bytes) {
  const store = core.memoryStore(); store.append('file.phr', bytes);
  const h = core.open('phr', { writer: 'reader', store, frame: false }), all = core.entries(h);
  const head = all.find((e) => e.kind === 'phr-header');
  if (!head) throw bad('NOT_PHR', 'this is not a Foldbase .phr file');
  const { format, reads, by, saved } = head.body || {};
  if (!(Number(reads) <= FORMAT)) throw bad('NEWER', `this file was saved by a newer Foldbase (format ${Number(format) || '?'}), which this one cannot read. Open it with that version or a later one.`);
  const objects = new Map();
  for (const e of all) if (e.kind === 'phr-object' && typeof e.addr === 'string' && typeof e.body?.b === 'string') objects.set(e.addr, unb64(e.body.b));
  const end = all.find((e) => e.kind === 'phr-end');
  const info = core.streamInfo(h, 'file.phr');
  if (info.corrupt.length || info.pending || !end || end.body.objects !== objects.size) throw bad('DAMAGED', 'this file is cut off or damaged: use another copy of it');
  return { sealed: writeSpaceFile(objects), format, by: String(by || ''), saved: String(saved || '') };
}
