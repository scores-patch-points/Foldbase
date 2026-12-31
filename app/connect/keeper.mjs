// keeper.mjs: the one process that holds an open space and answers AI tools from it. A person starts it with their words (`foldbase unlock`, or `foldbase serve`);
// the key stays in this process's memory, and it closes itself when nobody has asked for a while.
// An AI tool has only a lease: a random secret the person gave it with `foldbase lease`. The keeper keeps the lease's hash, not the lease. Being on this
// computer, or logged in as the same person, is not permission: every call shows a lease or is refused. Every answer comes through leased.mjs, and every call is
// written down first (hyphae/ai-journal.mjs).
// It listens on a file (a Unix socket) in the space's folder that only this login can open, and, where AIs have their own login (local/ai-login.mjs), on a second one
// that login can open. One line of JSON each way.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Refused, model } from './data.mjs';
import { same } from './guard.mjs';
import { Said, fieldsNamed } from './leased.mjs';
import { callTool, TOOLS } from './tools.mjs';
import { grant, revoke } from '../hyphae/agent.mjs';
import { want } from '../keys/sig-ground/agent-want.mjs';
import { makeWall } from '../hyphae/ai-wall.mjs';
import { makeJournal, aiRow } from '../hyphae/ai-journal.mjs';
import { startJudge } from '../hyphae/ai-judge.mjs';
import { readerPython } from '../local/ai-reader.mjs';

const digest = (s) => createHash('sha256').update(String(s)).digest('hex');
const LINE_MAX = 1024 * 1024, IDLE_MS = 15 * 60_000, GUESS_MS = 1000, APP_ROWS = 500, VIEWS = 20, LOOK_ROWS = 5000;   // typed gaps: one question's size; how long unasked before it locks; the wait after wrong words; the app's rows taken at once; screens looking at once; rows given to one
const HOW = 'at a terminal run `foldbase unlock`, then `foldbase lease --agent NAME --for 2h`, and put what it prints in this AI\'s settings as FOLDBASE_LEASE_TOKEN';
export const NO_LEASE = `Foldbase shows an AI nothing without a lease: ${HOW}.`;
/** for an assistant connected before leases: its settings hold what opens everything */
export const OLD_WAY = (names) => `This connection was made the old way and is closed: take ${names.join(' and ')} out of this AI's settings, ${HOW}.`;

/** where the keeper of this folder listens. A socket's path can be about 100 letters: a longer one is kept under /tmp, in a folder only this login can enter */
export function doorOf(dir) {
  const own = path.join(dir, 'door.sock');
  if (Buffer.byteLength(own) < 100) return own;
  return path.join('/tmp', `foldbase-${os.userInfo().uid}`, `${digest(path.resolve(dir)).slice(0, 16)}.sock`);
}
export const journalFile = (dir) => path.join(dir, 'ai-audit.log');
export async function journalOf(space, dir) {
  const file = journalFile(dir);
  return makeJournal({
    secret: await space.vaultKey(), head: () => space.aiRecord('ai-audit'), keepHead: (t) => space.keepAiRecord('ai-audit', t),
    read: async () => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } },
    append: async (line) => { const fd = fs.openSync(file, 'a', 0o600); try { fs.writeSync(fd, line); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } },
  });
}

/** `session`: open, or able to open. `judge`: ai-judge.mjs, or null (free text is then withheld). */
export async function makeKeeper(session, { judge = null, log = () => {}, now = () => Date.now() } = {}) {
  const space = await session.get(), journal = await journalOf(space, session.dir), secret = await space.vaultKey();
  const first = await journal.check(); if (first.problem) log(`the AI record is damaged: ${first.problem}. Until it is set aside (foldbase audit --set-aside) every AI is refused`);
  let leases = JSON.parse((await space.aiRecord('ai-leases')) || '[]'), asked = now(), busy = Promise.resolve();
  const keep = () => space.keepAiRecord('ai-leases', JSON.stringify(leases));
  const views = new Set();   // hashes of the keys to look (`watch`), for as long as this process holds the space open
  const sessions = new Map();   // one gate for each lease, and a wall of its own: a stand-in is the same within a lease and another in the next, so what two assistants were shown cannot be laid side by side
  const wallFor = (lease) => makeWall({ key: new Uint8Array(createHmac('sha256', secret).update(`stand-ins of lease ${lease.id}`).digest()), judge, log });
  const forget = () => { for (const s of sessions.values()) s.o.wall.forget(); sessions.clear(); };
  const find = (token) => { const h = digest(token || ''); return leases.find((l) => same(l.token, h)); };

  const keeper = {
    journal,
    list: () => leases.map(({ lease, ended }) => ({ id: lease.id, agent: lease.agent, purpose: lease.purpose, mode: lease.mode, until: lease.expires, ended: ended?.at ?? null })),
    async lease({ agent, purpose = 'not said', mode = 'gated', expires, fields = [] }) {
      const m = fields.length ? model(await session.fresh()) : null;
      for (const name of fields) { const hits = fieldsNamed(m, name); if (hits.length !== 1) throw new Refused(hits.length ? `more than one field is called ${name}. Say which: ${hits.map((h) => h.full).join(', ')}` : `there is no field called ${name}. Write it as Table.Field`); }
      const lease = grant(want({ agent, purpose, mode }), { expires, open: { fields }, now: now() }), token = `fbl_${randomBytes(32).toString('base64url')}`;
      leases = [...leases.filter((l) => l.lease.expires > now() - 30 * 86_400_000), { token: digest(token), lease }]; await keep();
      return { lease: token, id: lease.id, agent: lease.agent, mode: lease.mode, until: new Date(lease.expires).toISOString() };
    },
    async end(which) {
      const mine = leases.filter((l) => !l.ended && (l.lease.id === which || l.lease.agent === which));
      if (!mine.length) throw new Refused('there is no lease by that id or name');
      for (const l of mine) l.ended = revoke(l.lease, { now: now(), why: 'ended by the person' });
      await keep(); return mine.map((l) => l.lease.id);
    },
    /** Heimdall's screen (heimdall-ui.js): the person's words, proved once, give a key that can read the record and end a pass, and nothing else */
    watch() { const view = `fbv_${randomBytes(32).toString('base64url')}`; views.add(digest(view)); if (views.size > VIEWS) views.delete(views.values().next().value); return { view }; },
    async look({ since = 0 } = {}) { const { rows, problem } = await journal.check(); return { problem, rows: rows.filter((r) => r.at >= Number(since)).slice(-LOOK_ROWS), leases: keeper.list() }; },
    /** the one way in for an AI: a lease, a tool, and what it asks. Throws Said. */
    async ask(token, tool, args, door) {
      const known = TOOLS.some((t) => t.name === tool && !t.shell) ? tool : 'unknown', held = find(token);
      if (!held) { await journal.write({ at: now(), agent: 'no lease', door, tool: known, refused: 'no lease' }); throw new Said(NO_LEASE, 401); }
      let s = sessions.get(held.token);
      if (!s) sessions.set(held.token, s = { o: { gated: true, wall: wallFor(held.lease), leaseNow: () => ({ lease: held.lease, revoked: held.ended ? [held.ended] : [] }) }, one: (w) => session.one(w), fresh: () => session.fresh() });
      asked = now();
      let kept = false; s.o.onAudit = (row) => { kept = true; return journal.write({ ...row, door }); };
      try { if (known === 'unknown') throw new Said('there is no such tool for an AI', 403); return await callTool(s, known, args); }
      catch (e) {
        if (!kept) await journal.write({ at: now(), agent: held.lease.agent, lease: held.lease.id, mode: held.lease.mode, door, tool: known, refused: e.status === 403 ? 'not allowed' : 'not answered' });
        if (e.cause) log(`${known}: ${e.cause.message}`);
        throw e instanceof Said ? e : new Said('the door could not answer that. The reason is shown to the owner, not to an outside agent', e.status || 500);
      }
    },
  };
  /** rows of the person's own app, told here so that `foldbase audit` shows them too. They can only be added, each once, and say which door of the app they are. */
  const told = new Set(first.rows.map((r) => r.id).filter(Boolean));
  keeper.fromApp = async (rows) => {
    let kept = 0;
    for (const r of (Array.isArray(rows) ? rows : []).slice(0, APP_ROWS)) { if (!r?.id || told.has(String(r.id))) continue; await journal.write({ ...aiRow(r), standIn: r.sealed, door: `app: ${String(r.door || '')}` }); told.add(String(r.id)); kept++; }
    return { kept };
  };
  // one at a time, so that a row and its answer belong together
  const alone = (f) => (...a) => { const done = busy.then(() => f(...a)); busy = done.catch(() => {}); return done; };
  keeper.ask = alone(keeper.ask); keeper.fromApp = alone(keeper.fromApp);
  keeper.idle = () => now() - asked;

  /** answer on these sockets until close(); `onIdle` once nobody has asked for `idleMs` */
  keeper.listen = async ({ doors = [doorOf(session.dir)], idleMs = IDLE_MS, onIdle = () => {}, onLock = () => {} } = {}) => {
    const handle = async (m, own) => {
      if (m.op === 'ask') return keeper.ask(m.lease, m.tool, m.args, 'mcp');
      if (!own) throw new Refused('not from here', 403);
      if (m.op === 'app') return keeper.fromApp(m.rows);
      if (m.op === 'lock') return { locked: true };   // anyone on this login may lock; only words unlock
      if (m.view !== undefined) {
        if (!views.has(digest(m.view))) throw new Refused('say your words again: this Foldbase was locked since', 410);
        if (m.op === 'look') return keeper.look(m);
        if (m.op === 'end') return keeper.end(m.which);
        throw new Refused('unknown request');
      }
      if (!session.provedBy(m.words)) { await new Promise((r) => setTimeout(r, GUESS_MS)); throw new Refused('those are not the words', 401); }
      if (m.op === 'lease') return keeper.lease(m);
      if (m.op === 'end') return keeper.end(m.which);
      if (m.op === 'leases') return keeper.list();
      if (m.op === 'watch') return keeper.watch();
      throw new Refused('unknown request');
    };
    const servers = [];
    for (const [i, at] of doors.entries()) {
      const holder = path.dirname(at); if (i === 0) { fs.mkdirSync(holder, { recursive: true, mode: 0o700 }); const st = fs.statSync(holder); if (st.uid !== process.getuid()) throw new Refused(`${holder} belongs to someone else`); }
      if (fs.existsSync(at)) { if (await answers(at)) throw new Refused('this Foldbase is already unlocked', 409); fs.rmSync(at, { force: true }); }
      const server = net.createServer((c) => {
        let buffer = '', turn = Promise.resolve(); c.setEncoding('utf8'); c.on('error', () => {});
        c.on('data', (d) => {
          buffer += d; if (buffer.length > LINE_MAX) return c.destroy();
          let k; while ((k = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, k); buffer = buffer.slice(k + 1);
            turn = turn.then(async () => {
              let m, out; try { m = JSON.parse(line); out = { result: await handle(m, i === 0) }; } catch (e) { out = { error: e instanceof Refused || e.name === 'LeaseError' ? e.message : 'that did not work', status: e.status || 500 }; if (!(e instanceof Refused)) log(e.message); }
              c.write(`${JSON.stringify({ id: m?.id, ...out })}\n`); if (m?.op === 'lock' && i === 0) onLock();
            });
          }
        });
      });
      const mask = process.umask(i === 0 ? 0o177 : 0o117);
      try { await new Promise((ok, no) => { server.once('error', no); server.listen(at, ok); }); } finally { process.umask(mask); }
      servers.push([server, at]);
    }
    const timer = idleMs ? setInterval(() => { if (keeper.idle() > idleMs) onIdle(); }, Math.min(idleMs, 5000)) : null;
    keeper.close = () => { clearInterval(timer); for (const [s, at] of servers) { s.close(); fs.rmSync(at, { force: true }); } forget(); judge?.close?.(); };
    return doors;
  };
  keeper.close = () => { forget(); judge?.close?.(); };
  return keeper;
}

const answers = (at) => new Promise((ok) => { const c = net.connect(at); c.once('connect', () => { c.destroy(); ok(true); }); c.once('error', () => ok(false)); });

/** ask the keeper listening at `at`. Resolves its answer, or throws Refused with its words. */
export function askKeeper(at, message) {
  return new Promise((ok, no) => {
    const c = net.connect(at); let buffer = ''; c.setEncoding('utf8');
    c.once('connect', () => c.write(`${JSON.stringify({ id: 1, ...message })}\n`));
    c.on('error', () => no(new Refused('this Foldbase is locked. The person opens it at the terminal: foldbase unlock', 401)));
    c.on('close', () => no(new Refused('Foldbase was locked before it answered', 401)));
    c.on('data', (d) => { buffer += d; const k = buffer.indexOf('\n'); if (k < 0) return; let j; try { j = JSON.parse(buffer.slice(0, k)); } catch { return no(new Refused('no answer that can be read')); } if (j.error) no(new Refused(j.error, j.status)); else ok(j.result); c.destroy(); });
  });
}

/** the judge: the reader installed here (local/ai-reader.mjs), or the Python named in FOLDBASE_JUDGE (with FOLDBASE_JUDGE_MODEL), or null. FOLDBASE_JUDGE=off: none. Read from the person's own environment, never an AI's. */
export function judgeFrom(env, log) {
  const python = env.FOLDBASE_JUDGE === 'off' ? null : env.FOLDBASE_JUDGE || readerPython(env);
  return python ? startJudge({ python, ...(env.FOLDBASE_JUDGE && env.FOLDBASE_JUDGE_MODEL ? { model: env.FOLDBASE_JUDGE_MODEL } : {}), log }) : null;
}
