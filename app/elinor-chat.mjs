// elinor-chat.mjs: AI Chat's reader on this computer is Elinor. The page asks ./reader/api/{state,new,chat} (vendor/chat/reader-client.mjs); this answers by
// asking Elinor's own chat door (chat.mjs of the installed instance). There is no second reader: the door is hers, this only carries words to it and back.
//   the space: what the page hands the chat to read is left on a desk (her desk.mjs, a pharos log in a folder), which her door reads; an answer from it cites the item.
//   The desk is a temporary folder, deleted when she is let go; what she read there is thrown away when an item goes. Of the space, only the question goes into her own log.
//   AS IT COMES: what she is doing and has said so far is handed on while she works (say's second argument; the page asks for lines, application/x-ndjson). A model the person chose beside her changes nothing here.
//   WHERE IT IS QUICKEST: where the person has named the front of their own nodes (hyphae/nearest.mjs; FOLDBASE_ELINOR_FRONT, an address on this computer), a talk that holds nothing of the space goes to whichever node is quickest now, and
//   this computer's own door is the way back. Once something of the space has been handed in, its talk stays on this computer, as nearest.mjs has it for a file. Typed gap: a talk that changes places is not remembered at the new one.
//   the web: what she offers to look up is held here with the exact words, and nothing is sent until the person presses (her /look).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { findInstance, dictionaryGap } from './elinor-bridge.mjs';
import { replyOf, doingOf } from './elinor-reply.mjs';
export { replyOf };

const PASSED = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER'];
const IDLE_MS = 30 * 60_000;   // she holds gigabytes; let go of her after half an hour without a word
const LIBRARY_WAIT_S = 30, STAGE_LIMIT_MS = 9 * 60_000;
export const STILL = 'I am still working on that. The answer will come here.';

/** the node to run her with: the computer's own, else this program run as node */
function nodeHere() {
  const own = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].find((p) => fs.existsSync(p));
  return own ? { bin: own, env: {} } : { bin: process.execPath, env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
}
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const DESK = 'foldbase-elinor-desk-';
/** a desk holds the person's words, so one left by a process that was killed is removed */
function sweep() { for (const n of fs.readdirSync(os.tmpdir())) { const pid = n.startsWith(DESK) && Number(n.slice(DESK.length).split('-')[0]); if (pid) { try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(os.tmpdir(), n), { recursive: true, force: true }); } } } }

// an instance made before the door moved here has chat.mjs at its root; one made since has none, and the door is this repo's
const OWN_DOOR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'elinor', 'chat');
const doorOf = (home) => (!fs.existsSync(path.join(home, 'chat.mjs')) && fs.existsSync(path.join(home, 'parts')) ? OWN_DOOR : home);
const hasDeskLibrary = (home) => { try { return fs.readFileSync(path.join(doorOf(home), 'chat.mjs'), 'utf8').includes('ELINOR_DESK_LIBRARY'); } catch { return false; } };

/** the front of the person's nodes, only ever on this computer */
export function frontOf(a) { try { const u = new URL(a); return u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) ? u.origin : null; } catch { return null; } }
export function makeElinorChat({ front = frontOf(process.env.FOLDBASE_ELINOR_FRONT), find = () => findInstance(), spawn = nodeSpawn, get = fetch, replyMs = 60_000, stopMs = 10 * 60_000, idleMs = IDLE_MS } = {}) {
  let door = null, child = null, idle = null, talk = randomUUID(), last = '';
  let handed = new Set(), desk = null, deskDir = null, offered = null, offeredAt = null;   // handed: what the page has given to read since it last started over
  const onDesk = new Set();
  const dropDesk = () => { if (deskDir) fs.rmSync(deskDir, { recursive: true, force: true }); deskDir = null; desk = null; onDesk.clear(); };
  const close = () => { clearTimeout(idle); if (child) child.kill(); child = null; door = null; offered = null; dropDesk(); };
  const touch = () => { clearTimeout(idle); idle = setTimeout(close, idleMs); idle.unref?.(); };

  async function start(inst) {
    const node = nodeHere();
    const env = { ...Object.fromEntries(PASSED.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...node.env, ELINOR_DOOR: inst.env.HL_DOOR, INSTANCE_ROOT: inst.home };
    // a desk only for an Elinor whose door also asks the library beside it; an older one reads nothing of the space, and says so
    if (fs.existsSync(path.join(doorOf(inst.home), 'desk.mjs')) && hasDeskLibrary(inst.home)) { dropDesk(); sweep(); deskDir = fs.mkdtempSync(path.join(os.tmpdir(), `${DESK}${process.pid}-`)); Object.assign(env, { ELINOR_DESK: deskDir, ELINOR_DESK_LIBRARY: '1' }); }
    env.ELINOR_LIBRARY_WAIT = String(LIBRARY_WAIT_S);
    env.ELINOR_STAGE_LIMIT_MS = String(STAGE_LIMIT_MS);   // on a busy computer a part can take minutes to load; the chat does not wait on it (inTurn)
    const run = (args) => spawn(node.bin, args, { cwd: inst.home, env, stdio: ['ignore', 'ignore', 'pipe'] });
    const said = (c) => { c.stderr?.on('data', (d) => { last = (last + d).slice(-600); if (process.env.FOLDBASE_ELINOR_LOG) fs.appendFileSync(process.env.FOLDBASE_ELINOR_LOG, d); }); return c; };
    // her dictionary first: her own start brings it up, on the port her own settings name
    if (await dictionaryGap(inst, get)) {
      const s = said(run([fs.existsSync(path.join(inst.home, 'start.mjs')) || !inst.env.PHAROS_HOME ? 'start.mjs' : path.join(inst.env.PHAROS_HOME, 'instance', 'start.mjs')]));
      const code = await new Promise((ok) => { s.on('exit', ok); s.on('error', () => ok(-1)); });
      if (code !== 0) throw new Error(`Elinor could not start: ${last.trim().split('\n').pop() || 'no reason given'}`);
    }
    const port = await freePort(), c = said(run([doorOf(inst.home) === inst.home ? 'chat.mjs' : path.join(OWN_DOOR, 'chat.mjs'), String(port)])); child = c;
    let gone = false; c.on('exit', () => { gone = true; if (child === c) { child = null; door = null; } });
    const url = `http://127.0.0.1:${port}`;
    for (;;) {
      if (gone) throw new Error(`Elinor could not start: ${last.trim().split('\n').pop() || 'no reason given'}`);
      try { if ((await get(url + '/')).ok) return url; } catch { /* not listening yet */ }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  let starting = null, failed = '';
  const up = (inst) => (starting ||= start(inst).then((u) => { door = u; failed = ''; return u; }, (e) => { failed = e.message; close(); throw e; }).finally(() => { starting = null; }));

  /** the desk made to hold just what was handed: what has gone is said to be gone (she then throws away what she read), what is new is left on it */
  async function lay(inst) {
    if (!desk) {
      const Ph = await import(inst.env.PHAROS_LIB), { openDesk } = await import(pathToFileURL(path.join(doorOf(inst.home), 'desk.mjs')).href);
      desk = openDesk({ dir: deskDir, P: Ph, writer: 'foldbase' });
    }
    const want = new Map([...handed].map((t) => [createHash('sha256').update(t).digest('hex'), t]));
    // what was said from an item that has gone holds its words: any reply not yet taken goes with it
    if ([...onDesk].some((k) => !want.has(k))) for (const n of fs.readdirSync(path.join(deskDir, 'blobs'))) fs.rmSync(path.join(deskDir, 'blobs', n), { force: true });
    for (const k of onDesk) if (!want.has(k)) { fs.rmSync(path.join(deskDir, 'items', k), { force: true }); desk.say('space.gone', `gone:${randomUUID()}`, { item: k }); onDesk.delete(k); }
    for (const [k, t] of want) if (!onDesk.has(k)) { fs.writeFileSync(path.join(deskDir, 'items', k), t, { mode: 0o600 }); desk.say('space.item', `item:${randomUUID()}`, { item: k, hash: k, type: 'text', title: 'item' }); onDesk.add(k); }
  }
  /** a saying left on the desk, and her reply taken off it: the same lines her door would stream */
  async function overDesk(message, on) {
    const id = randomUUID(), mine = desk, dir = deskDir, had = new Set();
    const take = (e) => { const said = JSON.parse(mine.read(e.body.blob) || '{}'); fs.rmSync(path.join(dir, 'blobs', e.body.blob), { force: true }); return said; };
    mine.say('space.message', `message:${id}`, { id, chat: talk, text: message });
    for (;;) {
      if (!child || desk !== mine) throw new Error('gone');
      const E = mine.entries().filter((x) => x.body?.re === id);
      for (const p of E) if (p.kind === 'elinor.part' && !had.has(p.id)) { had.add(p.id); for (const l of take(p).out || []) on(l); }
      const e = E.find((x) => x.kind === 'elinor.reply');
      if (e) { const said = take(e); return said.out || [{ error: said.text }]; }
      touch();
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  /** her lines as the reply the page shows; an offer to look on the web is held for the press */
  function replied(lines, at = null) {
    const o = lines.map((l) => l.offer || l.choose || l.books).filter((x) => x && x.id).pop();
    // books: her library can be read for it, which takes about a minute; sends: the words the web would be sent
    offered = o ? { id: String(o.id), sends: o.sends ? String(o.sends) : '', books: lines.some((l) => l.choose || l.books) } : null; offeredAt = at;
    const cites = lines.flatMap((l) => l.shelf?.answers || []).map((a) => ({ quote: a.t }));
    // none: she has only an offer to make, so a model's answer is not kept company by it
    const only = offered && lines.every((l) => l.choose || l.offer || l.books || l.free || doingOf(l) !== null);
    return { handled: true, ...(only ? { none: true } : {}), text: replyOf(lines) || failed || (offered ? 'I have no answer here.' : 'Elinor said nothing.'), ...(cites.length ? { cites } : {}) };
  }
  async function post(route, body, on = () => {}, at = door) {
    const r = await get(at + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error(`Elinor answered ${r.status}.`), { said: true });
    const lines = [], take = (l) => { if (!l.trim()) return; let x; try { x = JSON.parse(l); } catch { return; } lines.push(x); on(x); };
    if (!r.body) { for (const l of (await r.text()).split('\n')) take(l); return lines; }
    const text = new TextDecoder(); let buf = '';
    for await (const d of r.body) { buf += text.decode(d, { stream: true }); const L = buf.split('\n'); buf = L.pop(); L.forEach(take); }
    take(buf + text.decode()); return lines;
  }
  /** does any of the person's nodes answer now? */
  const frontUp = async () => { if (!front) return false; try { const r = await get(front + '/nodes', { signal: AbortSignal.timeout(500) }); return r.ok && Object.values((await r.json()).nodes || {}).some((n) => n.ms != null); } catch { return false; } };
  // ONE SAYING AT A TIME, AND THE CHAT IS NOT LEFT HANGING: past replyMs she is said to be still at it, and the page fetches what she answers when it is there (later), or it is given with the next message; past stopMs she is let go
  let late = null;
  /** an answer that quotes what is no longer in the space is not given */
  const fit = (out) => ((out.cites || []).some((c) => ![...handed].some((t) => t.includes(c.quote))) ? { handled: true, text: 'Your space changed. Ask again.' } : out);
  /** what was still being worked on: { waiting } while it is, its answer once, and {} when there is none */
  function later() { if (!late) return {}; if (!late.out) return { waiting: true }; const out = fit(late.out), q = late.q; late = null; return { q, out }; }
  /** on({ doing } | { so }): what she is doing, and what she has said so far, as it comes. left: a promise kept when whoever asked has gone; nothing is kept for them */
  async function inTurn(message, on = () => {}, left = null) {
    let was = null;
    // what has left the space leaves the desk at once, even while she is busy
    const found = find();
    if (desk && !found.gap) { try { await lay(found); } catch (e) { last = `${last}${e.message}\n`.slice(-600); } }
    if (late) {
      if (!late.out) return { handled: true, text: `I am still working on “${late.q}”. Send this again in a while.` };
      was = late; late = null;
      was.out = fit(was.out);
      if (was.q === message) return was.out;
    }
    const job = { q: message, out: null };
    const done = one(message, job, (x) => { if (late !== job) on(x); }).then((out) => (job.out = out), (e) => (job.out = { handled: false, text: `Elinor could not answer: ${e.message}` }));
    let t; const out = await Promise.race([done, new Promise((ok) => { t = setTimeout(ok, replyMs, null); }), ...(left ? [left.then(() => ({ handled: false, text: '' }))] : [])]); clearTimeout(t);
    let reply = out;
    if (!reply) {
      late = job;
      const stop = setTimeout(() => { if (late === job && !job.out) { job.stopped = true; close(); job.out = { handled: true, text: 'That took too long, so I stopped.' }; } }, stopMs); stop.unref?.();
      reply = { handled: true, text: STILL, later: true };
    }
    return was ? { ...reply, text: `To “${was.q}”:\n\n${was.out.text}\n\n---\n\n${reply.text}`, ...(was.out.cites ? { cites: [...was.out.cites, ...(reply.cites || [])] } : {}) } : reply;
  }
  return {
    close,
    say: inTurn,
    later,
    /** one item of the space, as the page hands it to be read */
    attach(text) { if (text && handed.size < 2000) handed.add(text); },
    offer: () => offered,
    /** the press: only what was offered, by its id */
    async look(id, { books = false, on = () => {} } = {}) {
      if (!(offeredAt || door) || !offered || offered.id !== id) return { handled: false, text: 'There is nothing waiting to be looked up. Ask again.' };
      const at = offeredAt || door; offered = null; touch();
      const lines = []; try { const all = await post(books ? '/books' : '/look', { id }, (l) => { lines.push(l); telling(lines, l, on); }, at), out = replied(all, at === door ? null : at); return offered || out.text !== 'Elinor said nothing.' ? out : { handled: true, text: 'Nothing came back.' }; }
      catch (e) { return { handled: false, text: e.said ? e.message : 'Elinor stopped while looking.' }; }
    },
    /** true when there is an Elinor on this computer; asking also starts her, so the first question waits less */
    state() {
      const inst = find(); if (inst.gap) return { ok: false, why: inst.why };
      if (!door) up(inst).catch(() => {});
      return { ok: true, elinor: true, ready: !!door };
    },
    /** which edition of her is installed, as her last start wrote it */
    about() { const inst = find(); if (inst.gap) return { ok: false, why: inst.why }; try { const s = JSON.parse(fs.readFileSync(path.join(inst.home, 'run', 'instance.json'), 'utf8')); return { ok: true, edition: s.edition ?? null, versions: s.versions ?? {} }; } catch (e) { return { ok: false, why: e.message }; } },
    newTalk() { talk = randomUUID(); handed = new Set(); offered = null; },
  };
  async function one(message, job, on, again = true) {
      const inst = find(); if (inst.gap) return { handled: false, text: `Elinor is not here: ${inst.why}.` };
      if (!handed.size && !onDesk.size && await frontUp()) {
        const so = [];
        try { return replied(await post('/say', { id: talk, text: message, quick: true, always: false }, (l) => { so.push(l); telling(so, l, on); }, front), front); }
        catch (e) { last = `${last}${e.message}\n`.slice(-600); }   // none of them could: here, then
      }
      if (!door) { on({ doing: 'Elinor is starting…' }); try { await up(inst); } catch (e) { return { handled: false, text: e.message }; } }
      touch();
      const so = [], heard = (l) => { so.push(l); telling(so, l, on); };
      let lines;
      try {
        if (deskDir && (handed.size || onDesk.size)) await lay(inst);
        lines = deskDir && handed.size ? await overDesk(message, heard) : await post('/say', { id: talk, text: message, quick: true, always: false }, heard);
      } catch (e) {
        if (e.said) return { handled: false, text: e.message };
        if (!job.stopped) close();   // her door went down in the middle: she is started again and asked once more, and only then is it said
        if (again && !job.stopped) return one(message, job, on, false);
        return { handled: false, text: 'Elinor stopped while working on that. Your next message starts her again.' };
      }
      // a part that failed once (the dictionary late on a busy computer) is asked once more, before the person is told to
      if (again && !job.stopped && lines.some((l) => l.error) && lines.every((l) => l.error || l.free || doingOf(l) !== null)) { on({ doing: 'Trying again…' }); return one(message, job, on, false); }
      touch();
      const out = replied(lines);
      if (handed.size && !deskDir) out.text += '\n\nThis Elinor cannot read your space yet.';
      return out;
  }
}

/** one more line of hers, as what the page shows meanwhile */
function telling(lines, l, on) { const doing = doingOf(l); if (doing) on({ doing }); else { const so = replyOf(lines); if (so) on({ so }); } }

/** the routes, for serve.mjs: GET /reader/api/state, offer and later, POST /reader/api/new, /look ({ id, books }) and /chat ({ message, attached }). Asked for application/x-ndjson, /chat and /look give lines: { doing } and { so } as they come, then { done }. True when the request was one of them. */
export async function readerRoute(req, res, u, chat, say, { bodyMax = 1_000_000 } = {}) {
  if (u.pathname === '/reader/api/state' && req.method === 'GET') { const s = chat.state(); say(res, s.ok ? 200 : 404, s); return true; }
  if (u.pathname === '/reader/api/about' && req.method === 'GET') { const a = chat.about(); say(res, a.ok ? 200 : 404, a); return true; }
  if (u.pathname === '/reader/api/offer' && req.method === 'GET') { say(res, 200, { offer: chat.offer?.() || null }); return true; }
  if (u.pathname === '/reader/api/later' && req.method === 'GET') { say(res, 200, chat.later?.() || {}); return true; }
  if (req.method !== 'POST' || !['/reader/api/new', '/reader/api/chat', '/reader/api/look'].includes(u.pathname)) return false;
  if (!String(req.headers['content-type']).includes('application/json')) { say(res, 415, { error: 'json only' }); return true; }
  let body = ''; for await (const c of req) { body += c; if (body.length > bodyMax) { say(res, 413, { error: 'too long' }); return true; } }
  let m; try { m = JSON.parse(body || '{}'); } catch { say(res, 400, { error: 'not json' }); return true; }
  if (u.pathname === '/reader/api/new') { chat.newTalk(); say(res, 200, { ok: true }); return true; }
  if (m.attached) { chat.attach?.(String(m.message || '')); say(res, 200, { ok: true, handled: false, text: '' }); return true; }
  const work = (on, left) => (u.pathname === '/reader/api/look' ? chat.look(String(m.id || ''), { books: m.books === true, on }) : chat.say(String(m.message || '').slice(0, 8000), on, left)).catch((e) => ({ handled: false, text: `Elinor could not answer: ${e.message}` }));
  if (!String(req.headers.accept).includes('application/x-ndjson')) { say(res, 200, await work()); return true; }
  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  const put = (x) => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(x) + '\n'); };
  put({ doing: '' });   // the line is open before anything is worked out
  put({ done: await work(put, new Promise((ok) => res.on('close', ok))) }); res.end();
  return true;
}
