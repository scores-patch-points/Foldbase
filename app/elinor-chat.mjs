// elinor-chat.mjs: AI Chat's reader on this computer is Elinor. The page asks ./reader/api/{state,new,chat} (vendor/chat/reader-client.mjs); this answers by
// asking Elinor's own chat door (chat.mjs of the installed instance). There is no second reader: the door is hers, this only carries words to it and back.
//   the space: what the page hands the chat to read is left on a desk (her desk.mjs, a pharos log in a folder), which her door reads; an answer from it cites the item.
//   The desk is a temporary folder, deleted when she is let go; what she read there is thrown away when an item goes. Of the space, only the question goes into her own log.
//   the web: what she offers to look up is held here with the exact words, and nothing is sent until the person presses (her /look).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { findInstance, dictionaryGap } from './elinor-bridge.mjs';

const PASSED = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER'];
const IDLE_MS = 30 * 60_000;   // she holds gigabytes; let go of her after half an hour without a word
const LIBRARY_WAIT_S = 30, STAGE_LIMIT_MS = 9 * 60_000;
export const STILL = 'I am still working on that. Send another message in a while for the answer.';
export const STARTING = 'Elinor is starting. Ask again in a minute or two.';

/** the node to run her with: the computer's own, else this program run as node */
function nodeHere() {
  const own = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].find((p) => fs.existsSync(p));
  return own ? { bin: own, env: {} } : { bin: process.execPath, env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
}
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const DESK = 'foldbase-elinor-desk-';
/** a desk holds the person's words, so one left by a process that was killed is removed */
function sweep() { for (const n of fs.readdirSync(os.tmpdir())) { const pid = n.startsWith(DESK) && Number(n.slice(DESK.length).split('-')[0]); if (pid) { try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(os.tmpdir(), n), { recursive: true, force: true }); } } } }

const hasDeskLibrary = (home) => { try { return fs.readFileSync(path.join(home, 'chat.mjs'), 'utf8').includes('ELINOR_DESK_LIBRARY'); } catch { return false; } };

/** what her door streams back, one JSON object a line, as the text one reply shows. The kinds are those of her own page (page.html). */
export function replyOf(lines) {
  const out = []; let tale = '';
  for (const r of lines) {
    if (r.reading || 'looking' in r || r.begin) continue;
    if (r.found) out.push(foundText(r.found));
    else if (r.shelf) out.push(shelfText(r.shelf));
    else if (r.offer) continue;   // shown as a button, with the words that would be sent
    else if (r.answer && r.answer.text) out.push(`${r.answer.text}\n\nFrom: ${r.answer.from}`);
    else if (r.error) out.push('I could not finish that. Ask again.');
    else if (r.answer || r.note) out.push(String((r.answer && r.answer.gap) ?? r.note ?? ''));
    else if (r.gap) out.push(`I stopped: ${r.gap}`);
    else if (r.text) tale += (tale ? (r.para ? '\n\n' : ' ') : '') + r.text;
  }
  if (tale) out.unshift(tale);
  return out.join('\n\n').trim();
}
function shelfText(S) {
  if (S.table) return 'From your tables:\n' + JSON.stringify(S.table);
  if ((S.answers || []).length) return 'From your space:\n' + S.answers.map((a) => `- “${a.t}”`).join('\n');
  return 'Nothing in your space answers that.';
}
function foundText(F) {
  if (F.gap) return String(F.gap);
  const out = [`I heard: ${F.heard}.`];
  if (F.none) out.push('Nobody I read answers this.');
  for (const g of F.groups || []) out.push(`**${g.head}**\n` + g.lines.map((x) => `- ${x.t} [${x.ref}]${x.who ? ' ' + x.who : ''}`).join('\n'));
  if ((F.refs || []).length) out.push('**Sources**\n' + F.refs.map((m, i) => `${i + 1}. ${m.author ? m.author + ', ' : ''}${m.title}${m.year ? ' (' + m.year + ')' : ''}`).join('\n'));
  if (F.foot) out.push(F.foot);
  return out.join('\n\n');
}

export function makeElinorChat({ find = () => findInstance(), spawn = nodeSpawn, get = fetch, waitMs = 45_000, replyMs = 60_000, stopMs = 10 * 60_000, idleMs = IDLE_MS } = {}) {
  let door = null, child = null, idle = null, talk = randomUUID(), last = '';
  let handed = new Set(), desk = null, deskDir = null, offered = null;   // handed: what the page has given to read since it last started over
  const onDesk = new Set();
  const dropDesk = () => { if (deskDir) fs.rmSync(deskDir, { recursive: true, force: true }); deskDir = null; desk = null; onDesk.clear(); };
  const close = () => { clearTimeout(idle); if (child) child.kill(); child = null; door = null; offered = null; dropDesk(); };
  const touch = () => { clearTimeout(idle); idle = setTimeout(close, idleMs); idle.unref?.(); };

  async function start(inst) {
    const node = nodeHere();
    const env = { ...Object.fromEntries(PASSED.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...node.env, ELINOR_DOOR: inst.env.HL_DOOR };
    // a desk only for an Elinor whose door also asks the library beside it; an older one reads nothing of the space, and says so
    if (fs.existsSync(path.join(inst.home, 'desk.mjs')) && hasDeskLibrary(inst.home)) { dropDesk(); sweep(); deskDir = fs.mkdtempSync(path.join(os.tmpdir(), `${DESK}${process.pid}-`)); Object.assign(env, { ELINOR_DESK: deskDir, ELINOR_DESK_LIBRARY: '1' }); }
    env.ELINOR_LIBRARY_WAIT = String(LIBRARY_WAIT_S);
    env.ELINOR_STAGE_LIMIT_MS = String(STAGE_LIMIT_MS);   // on a busy computer a part can take minutes to load; the chat does not wait on it (inTurn)
    const run = (args) => spawn(node.bin, args, { cwd: inst.home, env, stdio: ['ignore', 'ignore', 'pipe'] });
    const said = (c) => { c.stderr?.on('data', (d) => { last = (last + d).slice(-600); if (process.env.FOLDBASE_ELINOR_LOG) fs.appendFileSync(process.env.FOLDBASE_ELINOR_LOG, d); }); return c; };
    // her dictionary first: her own start brings it up, on the port her own settings name
    if (await dictionaryGap(inst, get)) {
      const s = said(run(['start.mjs']));
      const code = await new Promise((ok) => { s.on('exit', ok); s.on('error', () => ok(-1)); });
      if (code !== 0) throw new Error(`Elinor could not start: ${last.trim().split('\n').pop() || 'no reason given'}`);
    }
    const port = await freePort(), c = said(run(['chat.mjs', String(port)])); child = c;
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
      const Ph = await import(inst.env.PHAROS_LIB), { openDesk } = await import(pathToFileURL(path.join(inst.home, 'desk.mjs')).href);
      desk = openDesk({ dir: deskDir, P: Ph, writer: 'foldbase' });
    }
    const want = new Map([...handed].map((t) => [createHash('sha256').update(t).digest('hex'), t]));
    // what was said from an item that has gone holds its words: any reply not yet taken goes with it
    if ([...onDesk].some((k) => !want.has(k))) for (const n of fs.readdirSync(path.join(deskDir, 'blobs'))) fs.rmSync(path.join(deskDir, 'blobs', n), { force: true });
    for (const k of onDesk) if (!want.has(k)) { fs.rmSync(path.join(deskDir, 'items', k), { force: true }); desk.say('space.gone', `gone:${randomUUID()}`, { item: k }); onDesk.delete(k); }
    for (const [k, t] of want) if (!onDesk.has(k)) { fs.writeFileSync(path.join(deskDir, 'items', k), t, { mode: 0o600 }); desk.say('space.item', `item:${randomUUID()}`, { item: k, hash: k, type: 'text', title: 'item' }); onDesk.add(k); }
  }
  /** a saying left on the desk, and her reply taken off it: the same lines her door would stream */
  async function overDesk(message) {
    const id = randomUUID(), mine = desk, dir = deskDir;
    mine.say('space.message', `message:${id}`, { id, chat: talk, text: message });
    for (;;) {
      if (!child || desk !== mine) throw new Error('gone');
      const e = mine.entries().find((x) => x.kind === 'elinor.reply' && x.body.re === id);
      if (e) { const said = JSON.parse(mine.read(e.body.blob)); fs.rmSync(path.join(dir, 'blobs', e.body.blob), { force: true }); return said.out || [{ error: said.text }]; }
      touch();
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  /** her lines as the reply the page shows; an offer to look on the web is held for the press */
  function replied(lines) {
    const o = lines.map((l) => l.offer).find((x) => x && x.id);
    offered = o ? { id: String(o.id), sends: String(o.sends) } : null;
    const cites = lines.flatMap((l) => l.shelf?.answers || []).map((a) => ({ quote: a.t }));
    return { handled: true, text: replyOf(lines) || failed || (offered ? 'I have no answer here.' : 'Elinor said nothing.'), ...(cites.length ? { cites } : {}) };
  }
  async function post(route, body) {
    const r = await get(door + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw Object.assign(new Error(`Elinor answered ${r.status}.`), { said: true });
    return text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  }
  // ONE SAYING AT A TIME, AND THE CHAT IS NOT LEFT HANGING: past replyMs she is said to be still at it, and what she answers is given with the next message; past stopMs she is let go
  let late = null;
  async function inTurn(message) {
    let was = null;
    // what has left the space leaves the desk at once, even while she is busy
    const found = find();
    if (desk && !found.gap) { try { await lay(found); } catch (e) { last = `${last}${e.message}\n`.slice(-600); } }
    if (late) {
      if (!late.out) return { handled: true, text: `I am still working on “${late.q}”. Send this again in a while.` };
      was = late; late = null;
      // an answer that quotes what is no longer in the space is not given
      if ((was.out.cites || []).some((c) => ![...handed].some((t) => t.includes(c.quote)))) was.out = { handled: true, text: 'Your space changed. Ask again.' };
      if (was.q === message) return was.out;
    }
    const job = { q: message, out: null };
    const done = one(message).then((out) => (job.out = out), (e) => (job.out = { handled: false, text: `Elinor could not answer: ${e.message}` }));
    let t; const out = await Promise.race([done, new Promise((ok) => { t = setTimeout(ok, replyMs, null); })]); clearTimeout(t);
    let reply = out;
    if (!reply) {
      late = job;
      const stop = setTimeout(() => { if (late === job && !job.out) { close(); job.out = { handled: true, text: 'That took too long, so I stopped.' }; } }, stopMs); stop.unref?.();
      reply = { handled: true, text: STILL };
    }
    return was ? { ...reply, text: `To “${was.q}”:\n\n${was.out.text}\n\n---\n\n${reply.text}`, ...(was.out.cites ? { cites: [...was.out.cites, ...(reply.cites || [])] } : {}) } : reply;
  }
  return {
    close,
    say: inTurn,
    /** one item of the space, as the page hands it to be read */
    attach(text) { if (text && handed.size < 2000) handed.add(text); },
    offer: () => offered,
    /** the press: only what was offered, by its id */
    async look(id) {
      if (!door || !offered || offered.id !== id) return { handled: false, text: 'There is nothing waiting to be looked up. Ask again.' };
      offered = null; touch();
      try { return { handled: true, text: replyOf(await post('/look', { id })) || 'Nothing came back.' }; }
      catch (e) { return { handled: false, text: e.said ? e.message : 'Elinor stopped while looking.' }; }
    },
    /** true when there is an Elinor on this computer; asking also starts her, so the first question waits less */
    state() {
      const inst = find(); if (inst.gap) return { ok: false, why: inst.why };
      if (!door) up(inst).catch(() => {});
      return { ok: true, elinor: true, ready: !!door };
    },
    newTalk() { talk = randomUUID(); handed = new Set(); offered = null; },
  };
  async function one(message) {
      const inst = find(); if (inst.gap) return { handled: false, text: `Elinor is not here: ${inst.why}.` };
      if (!door) {
        let timer; const wait = new Promise((r) => { timer = setTimeout(r, waitMs, null); });
        try { if (!(await Promise.race([up(inst), wait]))) return { handled: false, text: STARTING }; }
        catch (e) { return { handled: false, text: e.message }; }
        finally { clearTimeout(timer); }
      }
      touch();
      let lines;
      try {
        if (deskDir && (handed.size || onDesk.size)) await lay(inst);
        lines = deskDir && handed.size ? await overDesk(message) : await post('/say', { id: talk, text: message });
      } catch (e) {
        if (e.said) return { handled: false, text: e.message };
        close();   // her door went down in the middle: the next message starts her again
        return { handled: false, text: 'Elinor stopped while working on that. Your next message starts her again.' };
      }
      touch();
      const out = replied(lines);
      if (handed.size && !deskDir) out.text += '\n\nThis Elinor cannot read your space yet.';
      return out;
  }
}

/** the routes, for serve.mjs: GET /reader/api/state and offer, POST /reader/api/new, /look ({ id }) and /chat ({ message, attached }). True when the request was one of them. */
export async function readerRoute(req, res, u, chat, say, { bodyMax = 1_000_000 } = {}) {
  if (u.pathname === '/reader/api/state' && req.method === 'GET') { const s = chat.state(); say(res, s.ok ? 200 : 404, s); return true; }
  if (u.pathname === '/reader/api/offer' && req.method === 'GET') { say(res, 200, { offer: chat.offer?.() || null }); return true; }
  if (req.method !== 'POST' || !['/reader/api/new', '/reader/api/chat', '/reader/api/look'].includes(u.pathname)) return false;
  if (!String(req.headers['content-type']).includes('application/json')) { say(res, 415, { error: 'json only' }); return true; }
  let body = ''; for await (const c of req) { body += c; if (body.length > bodyMax) { say(res, 413, { error: 'too long' }); return true; } }
  let m; try { m = JSON.parse(body || '{}'); } catch { say(res, 400, { error: 'not json' }); return true; }
  if (u.pathname === '/reader/api/new') { chat.newTalk(); say(res, 200, { ok: true }); return true; }
  if (u.pathname === '/reader/api/look') { say(res, 200, await chat.look(String(m.id || ''))); return true; }
  if (m.attached) { chat.attach?.(String(m.message || '')); say(res, 200, { ok: true, handled: false, text: '' }); return true; }
  try { say(res, 200, await chat.say(String(m.message || '').slice(0, 8000))); }
  catch (e) { say(res, 200, { handled: false, text: `Elinor could not answer: ${e.message}` }); }
  return true;
}
