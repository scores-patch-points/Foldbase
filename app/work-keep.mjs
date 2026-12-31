// work-keep.mjs: what the queue of work (hyphae/queue.mjs) has written down on this device, so that a job outlives every program that holds it. Node only.
//   const disk = keepWork(folder, key)      for makeQueue({ disk }) / joinWork(space, { disk })
//
// ONLY WHILE IT LASTS. A job's files here go when it is over and its answer was fetched; an answer nobody fetched, after 30 days. The folder is this user's only, and every file in it is sealed (AES-256-GCM) under a key made from this
// device's own (engine.jobKey): what was asked, what files went with it and what came of it are nowhere in the clear.
//   <id>.book            the whole job, written beside and put in place at once          <id>.<n>.parts     what changed in one part since, a line each; n is the book's: lines of an older book are never laid over a newer one
//   <id>.asked/.answer   asked here, and what came of it                                 data/<sha-256>     a file the job needs
// Each is on the disk itself (fsync) before this returns, but for how far a part has come (`saved`), which is written twice a minute at most: losing that costs time and nothing else. A line cut off by a crash is left out.
// Typed gaps, hand-set: the 30 days, the half minute, and that a book is written anew when its lines are four times as long as it, or 1 MB.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const KEEP = 30 * 24 * 3600_000, SAVED = 30_000, LONG = 1 << 20;
const ID = /^[0-9a-f]{24}$/, HASH = /^[0-9a-f]{64}$/;   // regex-ok: a job's number and a file's hash; both can come from another device and become file names
export function keepWork(dir, keyHex, { onError = () => {}, now = Date.now } = {}) {
  const key = Buffer.from(keyHex, 'hex'), at = (...p) => path.join(dir, ...p), gen = new Map(), last = new Map(); fs.mkdirSync(at('data'), { recursive: true, mode: 0o700 });
  const seal = (b, name) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(name)); const body = Buffer.concat([c.update(b), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); };
  const open = (b, name) => { const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAAD(Buffer.from(name)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); };
  const sure = (f, how, b) => { const h = fs.openSync(f, how, 0o600); try { let n = 0; while (n < b.length) n += fs.writeSync(h, b, n); fs.fsyncSync(h); } finally { fs.closeSync(h); } };
  const settle = (d) => { if (process.platform === 'win32') return; const h = fs.openSync(d, 'r'); try { fs.fsyncSync(h); } finally { fs.closeSync(h); } };
  const whole = (name, b) => { const f = at(name), t = `${f}.new`; try { sure(t, 'w', seal(b, name)); fs.renameSync(t, f); } catch (e) { fs.rmSync(t, { force: true }); throw e; } settle(path.dirname(f)); };
  const read = (name) => open(fs.readFileSync(at(name)), name), json = (name) => JSON.parse(read(name).toString()), good = (id) => { if (!ID.test(id)) throw new Error('not a job\'s number'); return id; };
  const gone = (...names) => { for (const n of names) fs.rmSync(at(n), { force: true }); }, lines = (id) => fs.readdirSync(dir).filter((n) => n.startsWith(`${id}.`) && n.endsWith('.parts'));
  function load(id) {
    const { g, ...b } = json(`${id}.book`), name = `${id}.${g}.parts`; let text = ''; try { text = fs.readFileSync(at(name), 'utf8'); } catch { /* nothing changed since */ }
    for (const l of text.split('\n')) if (l) try { const { i, part } = JSON.parse(open(Buffer.from(l, 'base64'), name).toString()); b.parts[i] = { input: b.parts[i].input, ...part }; } catch { /* cut off */ } return { g, b };
  }
  const disk = {
    book(role, b) { const id = good(b.id), g = (gen.get(id)?.g || 0) + 1, text = Buffer.from(JSON.stringify({ ...b, role, g })); whole(`${id}.book`, text); gen.set(id, { g, size: 0, book: text.length }); gone(...lines(id).filter((n) => n !== `${id}.${g}.parts`)); },
    part(id, i, part) {
      const k = gen.get(good(id)); if (!k) return; const { saved, ...rest } = part, was = last.get(`${id}/${i}`), same = JSON.stringify(rest), only = was && was.same === same; if (only && now() - was.at < SAVED) return; last.set(`${id}/${i}`, { same, at: now() });
      const name = `${id}.${k.g}.parts`, line = Buffer.from(`${seal(Buffer.from(JSON.stringify({ i, part })), name).toString('base64')}\n`), first = !k.size; try { sure(at(name), 'a', line); if (first) settle(dir); } catch (e) { last.delete(`${id}/${i}`); throw e; }
      k.size += line.length; if (k.size > Math.max(LONG, 4 * k.book)) { const { b } = load(id); disk.book(b.role, b); }
    },
    drop(id) { good(id); gone(`${id}.book`, ...lines(id)); gen.delete(id); for (const n of last.keys()) if (n.startsWith(`${id}/`)) last.delete(n); },
    asked(id, a) { whole(`${good(id)}.asked`, Buffer.from(JSON.stringify(a))); }, answer(id, parts) { whole(`${good(id)}.answer`, Buffer.from(JSON.stringify(parts))); }, release(id) { good(id); gone(`${id}.asked`, `${id}.answer`); },
    data(hash, bytes) { if (!HASH.test(hash)) throw new Error('not a hash'); if (!fs.existsSync(at('data', hash))) whole(path.join('data', hash), bytes); }, undata(hash) { if (HASH.test(hash)) gone(path.join('data', hash)); },
    all() {
      const books = [], asked = [], data = new Map(); for (const n of fs.readdirSync(dir)) try {
        if (n.endsWith('.new')) gone(n); const id = n.slice(0, 24); if (!ID.test(id)) continue;
        if (n === `${id}.book`) { const { g, b } = load(id); gen.set(id, { g, size: LONG, book: 0 }); books.push(b); }
        else if (n === `${id}.asked`) { const a = { id, ...json(n) }, f = `${id}.answer`; if (fs.existsSync(at(f))) { if (now() - fs.statSync(at(f)).mtimeMs > KEEP) { disk.release(id); continue; } a.answer = json(f); } asked.push(a); }
      } catch (e) { onError(new Error(`a job written down here cannot be read (${n}): ${e.message}`)); }   // left where it is
      for (const n of fs.readdirSync(at('data'))) try { if (HASH.test(n)) data.set(n, new Uint8Array(read(path.join('data', n)))); else gone(path.join('data', n)); } catch (e) { onError(new Error(`a job's file cannot be read (${n}): ${e.message}`)); }
      return { books, asked, data };
    },
  };
  return disk;
}
