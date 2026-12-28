// flux-capacitor.mjs: FLUX CAPACITOR, the past of an open drive in a browser: every file as it was at any moment, put back or opened as a disk, and how much of the past is kept.
//   makeFlux(drive, { lock }) -> { url, close }     lock: { name, open(passphrase) -> drive, shut() } for a drive that is still locked: then the page asks for the passphrase (drive: null)
//   drive: { name, state, bytes(m, from, to), prove(piece) -> is it whole, become(prefix, then, line) -> changed, settled(line), keep(how), room() -> { size, free }, disk(when, line) -> folder, open(file, line): in the program it belongs to, or null,
//     split({ from, at, in, name }) -> { id }, compare(from, into), merge(from, into, chosen) -> changed, letGo(line, closed), lineDisk(line) -> folder, folderOf(line) }     lines of time: app/hyphae/lines.mjs. '' is the first
// Heard on 127.0.0.1 only, under a random name, so a page or program that only finds the port gets nothing. A file is handed over so that nothing in it can run here.
// Putting back is a change like any other: what was there before it is in the past, unless the drive keeps no past.
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { KEEPING, roomOf } from './hyphae/pieces.mjs';
import { makeNest } from './flux-nest.mjs';
import { makeProof } from './flux-proof.mjs';
import { foldApart, handed, isRecipe } from './hyphae/edit.mjs';
import page from './flux-page.mjs';

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', pdf: 'application/pdf' };
const PLAIN = new Set(['txt', 'md', 'json', 'js', 'mjs', 'css', 'html', 'csv', 'log', 'srt', 'xml', 'yml', 'yaml', 'py', 'sh', 'ts']);
const MARKS = 1500;   // typed gap: the most marks on the time line; more are put together, and what each holds is counted
const bad = (status, message) => Object.assign(new Error(message), { status });

export async function makeFlux(drive, { lock = null } = {}) {
  const key = crypto.randomBytes(24).toString('hex'); let state = drive?.state, held = null, turn = null, since = null, record = null, nest = null, kept = null, proof = null;
  const lineOf = (id = '') => { const L = state.lines.get(id); if (!L || L.closed !== null) throw bad(404, 'that line of time is not there'); return state.line(id); };
  const count = () => state.turn, nested = () => { if (nest?.of !== state) nest = { of: state, ...makeNest(state) }; return nest; };
  /** when something changed on a line: [when, how many], what changed in one second as one */
  const marksOf = (st) => {
    const per = new Map(); let undated = 0; for (const [, v] of st.each()) if (v.when === null) undated++; else { const s = Math.floor(v.when / 1000), x = per.get(s) || [0, 0]; per.set(s, [Math.max(x[0], v.when), x[1] + 1]); }
    let marks = [...per.values()].sort((a, b) => a[0] - b[0]); if (marks.length > MARKS) { const by = Math.ceil(marks.length / MARKS), l = []; for (let i = 0; i < marks.length; i += by) { const s = marks.slice(i, i + by); l.push([s.at(-1)[0], s.reduce((n, x) => n + x[1], 0)]); } marks = l; }
    return { marks, undated };
  };
  /** the drive at a moment, as folders. The last one asked for is held */
  const at = (when, line = '') => {
    const n = `${line} ${count()} ${state.held().length}`, st = lineOf(line); if (held && held.when === when && held.n === n) return held;
    const { made, gaps } = when === null ? { made: st.made, gaps: [] } : st.asOf(when), dirs = new Map([['', new Map()]]);
    const dir = (p) => { let d = dirs.get(p); if (!d) { dirs.set(p, d = new Map()); const i = p.lastIndexOf('/'), up = dir(i < 0 ? '' : p.slice(0, i)), name = p.slice(i + 1); if (!up.has(name)) up.set(name, null); } return d; };
    for (const [p, m] of made) { const i = p.lastIndexOf('/'); dir(i < 0 ? '' : p.slice(0, i)).set(p.slice(i + 1), m); if (m.note.t === 'd') dir(p); }
    return held = { when, n, st, made, dirs, gaps: new Set(gaps) };
  };
  /** a moment's work on reading back what would be put back (flux-proof.mjs) */
  const prove = (line, t, file, ms) => { if (proof?.of !== state) proof = { of: state, ...makeProof(state, drive.prove) }; return proof.step(line, t, file, ms); };
  /** the bytes there are now, and what each way of keeping would hold beside them. Asked again when something was done, or after a minute: some of the past is let go by its age */
  const pastOf = () => {
    if (kept && kept.of === state && kept.turn === state.turn && Date.now() - kept.at < 60e3) return kept; const bytes = (u) => { let n = 0; for (const i of u) if (!state.pieces[i].freed) n += roomOf(state.pieces[i]); return n; }, now = bytes(state.used());
    return kept = { of: state, turn: state.turn, at: Date.now(), now, modes: Object.fromEntries(Object.keys(KEEPING).map((k) => [k, bytes(state.wanted(k)) - now])) };
  };
  const time = (v) => { if (v === undefined || v === null || v === 'now') return null; const t = Number(v); if (!Number.isFinite(t)) throw bad(400, 'no such time'); return t; };
  const alike = (a, b) => a === b || (a.size === b.size && a.recipe.length === b.recipe.length && a.recipe.every((n, i) => n === b.recipe[i]));
  const api = {
    async drive({ line = '' } = {}) {
      if (!drive) return { locked: true, name: lock.name };
      const { marks, undated } = marksOf(lineOf(line)), N = nested();
      const { now, modes } = pastOf();
      return { name: drive.name, lockable: !!lock, opens: !!drive.open, folder: drive.folder || null, here: N.here(line), count: N.count(), closed: N.closed(), line, finished: drive.finished !== false, marks, undated, keeping: state.keeping, now, past: state.sizes().kept - now, modes, room: drive.room() };
    },
    /** the lines of time as a picture: app/flux-nest.mjs */
    async verse({ in: of, a = null, b = null, line = '' }) { return nested().view({ in: of, a, b, line }); },
    async find({ q = '' }) { return nested().find(q); },
    async free({ name = '' }) { return { name: nested().free(name) }; },
    async list({ when, dir = '', line = '' }) {
      const t = at(time(when), line), d = t.dirs.get(dir); if (!d) return { there: false, items: [] };
      const items = [...d].map(([name, m]) => { const p = dir ? `${dir}/${name}` : name, now = t.st.made.get(p); return { name, t: m?.note.t || 'd', size: m?.size || 0, mtime: m?.note.mtime || null, is: !m || m.note.t === 'd' ? '' : t.gaps.has(p) ? 'older' : t.when === null ? '' : !now ? 'gone' : alike(m, now) ? '' : 'changed' }; });
      return { there: true, gaps: t.gaps.size, items: items.sort((a, b) => (a.t === 'd') === (b.t === 'd') ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.t === 'd' ? -1 : 1) };
    },
    /** what kinds of change lie between then and now; with `op`, the things themselves */
    async between({ when, op, line = '' }) {
      const t = time(when), st = lineOf(line), n = `${line} ${count() + state.acts.length}`; if (t === null) return { ops: null };
      if (!since || since.t !== t || since.n !== n) since = { t, n, ops: st.between(t) };
      if (op) { if (!Object.hasOwn(since.ops, op)) throw bad(400, 'no such operator'); const l = since.ops[op].names || []; return { n: l.length, names: l.slice(0, 500) }; }
      return { ops: Object.fromEntries(Object.entries(since.ops).map(([k, { n, bytes }]) => [k, { n, bytes }])) };
    },
    async versions({ file, line = '' }) { return { versions: lineOf(line).versions(file).map((v) => ({ when: v.when, size: v.m?.size ?? null, there: !!v.m, whole: !!v.m && state.whole(v.m) })).reverse() }; },
    /** what changed when, latest first: [{ when, n, files: [[operator, name, was?]] }], what changed in one second as one */
    async record({ line = '', most = 200 }) {
      const st = lineOf(line), key = `${line} ${count()}`; if (record?.key !== key) {
        const per = new Map(), moved = new Map(), names = new Set(), at = (w) => { const s = w === null ? null : Math.floor(w / 1000); return per.get(s) || per.set(s, { when: w, n: 0, files: [] }).get(s); };
        for (const a of state.acts) if (a.op === 'CON' && a.on === line) moved.set(`${a.when} ${a.from}`, a.to).set(`${a.when} ${a.to}`, a);
        const put = (w, f) => { const g = at(w); g.when = Math.max(g.when, w); g.n++; if (g.files.length < 5) g.files.push(f); };
        for (const [name] of st.each()) names.add(name);
        for (const name of names) { let was = null; for (const { when, m } of st.versions(name)) { const act = moved.get(`${when} ${name}`), dir = (m || was)?.note.t === 'd'; if (act?.from && m) put(when, ['CON', name, act.from]); else if (!(act && !m) && !dir && (m || was)) put(when, [!m ? 'NUL' : was ? 'DEF' : 'INS', name]); was = m; } }
        record = { key, list: [...per.values()].sort((a, b) => b.when - a.when) };
      }
      return { more: Math.max(0, record.list.length - most), moments: record.list.slice(0, Number(most) || 200) };
    },
    /** what bringing `from` into `into` would do */
    async compare({ from, into }) { const c = await asked(() => drive.compare(from, into)), few = (l) => ({ n: l.length, items: l.slice(0, 1000) }); return { brings: few(c.brings), stays: few(c.stays), clashes: c.clashes }; },
  };
  const asked = async (go) => { try { return await go(); } catch (e) { throw bad(409, e.message); } };
  const acts = {
    async unlock({ passphrase }) {
      if (drive) return { open: true }; if (turn) throw bad(409, 'it is being opened'); if (typeof passphrase !== 'string' || !passphrase) throw bad(400, 'type the passphrase');
      turn = lock.open(passphrase); try { drive = await turn; state = drive.state; held = since = record = nest = null; } catch (e) { throw bad(403, e.message); } finally { turn = null; } return { open: true };
    },
    async lock() { if (!lock) throw bad(400, 'it is not locked here'); if (drive) { await lock.shut(); drive = null; state = null; held = null; } return { locked: true }; },
    /** an edit (name.fold.json) folded by whoever watches the shared log (app/hyphae/edit.mjs): -> { url } */
    async fold({ file, line = '' }) {
      const m = lineOf(line).made.get(file); if (!m || m.note.t !== 'f' || !isRecipe(file)) throw bad(404, 'that is not an edit');
      if (m.size > 1 << 20) throw bad(409, 'that recipe is too long'); const folder = drive.folder && (line ? await drive.lineDisk(line) : drive.folder); if (!folder) throw bad(409, 'the drive is not shown as a disk here, so nothing can read the clips');
      const give = { ...process.env }; if (give.FOLD_LOG?.startsWith('drive:')) give.FOLD_LOG = path.join(drive.folder, give.FOLD_LOG.slice('drive:'.length));   // the log lies on the drive itself (desktop/fold-beside.cjs)
      await drive.settled(line); return asked(async () => foldApart(JSON.parse(Buffer.from(await drive.bytes(m, 0, m.size)).toString('utf8')), { folder: path.join(folder, path.dirname(file)), project: drive.name, sequence: `${line ? `${line}/` : ''}${file}` }, handed(give)));
    },
    async open({ file, line = '' }) { const m = lineOf(line).made.get(file); if (!drive.open || !m || m.note.t !== 'f') throw bad(404, 'it is not there'); await drive.settled(line); await drive.open(file, line); return { opened: true }; },
    async prove({ when, line = '' }) { const t = time(when); if (t === null) throw bad(400, 'say when'); lineOf(line); const { bad: wrong, ...p } = await prove(line, t, '', 250); return { ...p, bad: wrong.slice(0, 20), wrong: wrong.length }; },
    async back({ when, file, line = '' }) {
      const t = time(when); if (t === null || typeof file !== 'string') throw bad(400, 'say what, and when');
      await drive.settled(line); const then = lineOf(line).asOf(t); if (file && !then.made.has(file) && ![...then.made.keys()].some((p) => p.startsWith(`${file}/`))) throw bad(404, 'it was not there then');
      const under = (p) => !file || p === file || p.startsWith(`${file}/`), lost = then.gaps.filter((p) => under(p) && !then.made.has(p)); if (lost.length) throw bad(409, `${lost.length} of the files there then were let go, so it cannot be put back whole. Put back the ones that are left one by one`);
      let p; do p = await prove(line, t, file, 250); while (!p.whole && p.done + p.bad.length < p.files); if (p.bad.length) throw bad(409, `${p.bad.length} of the ${p.files} files that would come back did not read back as they were: ${p.bad.slice(0, 3).join(', ')}${p.bad.length > 3 ? ' and more' : ''}. Nothing was changed`);
      const from = Date.now(); await new Promise((r) => setTimeout(r, 5)); const changed = await drive.become(file, then.made, line); await drive.settled(line); return { changed, from };
    },
    async keeping({ how }) { if (!Object.hasOwn(KEEPING, how)) throw bad(400, 'no such way'); await drive.keep(how); return { keeping: how }; },
    async disk({ when, line = '' }) { const t = time(when); lineOf(line); if (t === null && !line && !drive.folder) throw bad(400, 'this computer shows no disk'); return { folder: t === null ? line ? await drive.lineDisk(line) : drive.folder : await drive.disk(t, line) }; },
    async split({ from = '', when, dir = '', name }) { const t = time(when); if (typeof name !== 'string' || typeof dir !== 'string') throw bad(400, 'give it a name'); return asked(() => drive.split({ from, at: t, in: dir, name })); },
    async merge({ from, into, chosen = {} }) { const since = Date.now(); await new Promise((r) => setTimeout(r, 5)); return { changed: await asked(() => drive.merge(from, into, chosen)), from: since }; },
    async letgo({ line, closed = true }) { await asked(() => drive.letGo(line, closed !== false)); return { closed: closed !== false }; },
  };
  async function file(q, req, res) {
    const p = q.get('file'), m = at(time(q.get('when')), q.get('line') || '').made.get(p); if (!m || m.note.t !== 'f') throw bad(404, 'it was not there then');
    const ext = path.extname(p).slice(1).toLowerCase(), type = TYPES[ext] || (PLAIN.has(ext) ? 'text/plain; charset=utf-8' : null), r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');   // regex-ok: an HTTP range
    const from = r ? Number(r[1]) : 0, to = r && r[2] ? Math.min(m.size, Number(r[2]) + 1) : m.size; if (r && (from >= m.size || to <= from)) { res.writeHead(416, { 'content-range': `bytes */${m.size}` }); return res.end(); }
    res.writeHead(r ? 206 : 200, { ...common, 'content-type': type || 'application/octet-stream', 'content-length': to - from, 'accept-ranges': 'bytes', ...(r ? { 'content-range': `bytes ${from}-${to - 1}/${m.size}` } : {}), 'content-security-policy': `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'${ext === 'pdf' ? '' : '; sandbox'}`, 'content-disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(p)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}` });   // regex-ok: escapes a header
    for (let o = from; o < to && !res.destroyed; o += 1024 * 1024) if (!res.write(await drive.bytes(m, o, Math.min(to, o + 1024 * 1024)))) await new Promise((ok) => { res.once('drain', ok); res.once('close', ok); });
    res.end();
  }
  const common = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-site' };   // Foldbase's page, on another port of this computer, shows the files; it still needs the key
  const server = http.createServer(async (req, res) => {
    const json = (status, v) => { res.writeHead(status, { ...common, 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    try {
      const u = new URL(req.url, 'http://x'), [, k, what, name] = u.pathname.split('/'), a = Buffer.from(String(k)), b = Buffer.from(key);
      if (req.headers.host !== `127.0.0.1:${server.address().port}` || a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.writeHead(404); return res.end(); }
      if (req.method === 'GET' && !what) { res.writeHead(200, { ...common, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }); return res.end(page); }
      // Foldbase's own page, on this computer, may ask too: it has the address with the key in it (app/hyphae-place.js). No other site is answered
      const from = req.headers.origin; if (from && /^http:\/\/127\.0\.0\.1:\d+$/.test(from)) { res.setHeader('access-control-allow-origin', from); res.setHeader('vary', 'origin'); res.setHeader('access-control-expose-headers', 'content-range'); if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, range' }); return res.end(); } }   // regex-ok: an address
      if (!drive && what && !['drive', 'unlock'].includes(name)) throw bad(423, 'the drive is locked');
      if (req.method === 'GET' && what === 'file') return await file(u.searchParams, req, res);
      if (req.method === 'GET' && what === 'api' && Object.hasOwn(api, name)) return json(200, await api[name](Object.fromEntries(u.searchParams)));
      if (req.method === 'POST' && what === 'api' && Object.hasOwn(acts, name)) {
        if (req.headers['content-type'] !== 'application/json') throw bad(415, 'json');   // another site's page cannot send this without asking first
        let s = ''; for await (const d of req) { s += d; if (s.length > 65536) throw bad(413, 'too long'); } return json(200, await acts[name](JSON.parse(s)));
      }
      throw bad(404, 'nothing here');
    } catch (e) { if (res.headersSent) res.destroy(); else json(e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.message }); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/${key}/`, close: () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); }) };
}
