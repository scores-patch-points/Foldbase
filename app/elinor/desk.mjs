// desk.mjs: the courier's side of the desk, a folder shared with Elinor on one computer. A log of JSON lines, one file for each writer: entries are pharos's (same ids, from the vendored core), so her side reads them
// with her own pharos and nothing of hers is imported here. An item's text is in items/<hash> and nowhere in the log, so it is gone when the file is.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as core from '../vendor/pharos/core.mjs';

const KINDS = { 'space.item': 'INS·Figure', 'space.gone': 'NUL·Ground', 'space.message': 'INS·Figure', 'space.look': 'INS·Figure', 'space.mark': 'EVA·Figure' };
export const sha = (s) => createHash('sha256').update(s).digest('hex');
const lines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; } };   // a line still being written has no newline yet

export function openDesk(dir) {
  core.configure({ cells: JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')) });
  for (const d of ['items', 'blobs', 'marks']) fs.mkdirSync(path.join(dir, d), { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'foldbase.jsonl'), store = core.memoryStore();
  const had = lines(file), h = core.open('desk', { writer: 'foldbase', store, frame: !had.length });
  if (had.length) core.appendTo(h, 'foldbase.phr', had);
  const written = new Set(had.map((e) => e.id));
  const flush = () => { const add = core.entries(h).filter((e) => !written.has(e.id)); if (add.length) fs.appendFileSync(file, add.map((e) => core.canonical(e) + '\n').join(''), { mode: 0o600 }); for (const e of add) written.add(e.id); };
  const declared = new Set(core.entries(h).filter((e) => e.kind === 'kind').map((e) => e.body.name));
  for (const [name, cell] of Object.entries(KINDS)) if (!declared.has(name)) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
  flush();
  let n = had.length;
  return {
    dir,
    mine: () => core.entries(h),
    say(kind, id, body) { core.weave(h, { cell: KINDS[kind], kind, addr: `${kind}:${id}:${n++}`, body }); flush(); },   // the count makes the same thing said again a new entry
    theirs: () => ['elinor.jsonl', 'looker.jsonl'].flatMap((f) => lines(path.join(dir, f))).filter((e) => e.kind === 'elinor.reply'),
    put(text) { const k = sha(text); fs.writeFileSync(path.join(dir, 'items', k), text, { mode: 0o600 }); return k; },
    drop(k) { fs.rmSync(path.join(dir, 'items', k), { force: true }); },
    blob(k) { try { return fs.readFileSync(path.join(dir, 'blobs', k), 'utf8'); } catch { return null; } },
    took(k) { fs.rmSync(path.join(dir, 'blobs', k), { force: true }); },
    /** a mark's own words, for whoever keeps marks as tests (marks.mjs): a file, not the log, so it can be deleted */
    keepMark(id, m) { const f = path.join(dir, 'marks', `${sha(id).slice(0, 24)}.json`); if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify(m), { mode: 0o600 }); },
  };
}
