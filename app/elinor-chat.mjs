// elinor-chat.mjs: AI Chat's reader on this computer is Elinor. The page asks ./reader/api/{state,new,chat} (vendor/chat/reader-client.mjs); this answers by
// asking Elinor's own chat door (chat.mjs of the installed instance). There is no second reader: the door is hers, this only carries words to it and back.
//   typed gap: she does not read what is in the space yet. Notes and attached files the page sends to be read are not passed on.
//   typed gap: a web look-up she offers cannot be pressed from here, and that is said.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { findInstance, dictionaryGap } from './elinor-bridge.mjs';

const PASSED = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER'];
const IDLE_MS = 30 * 60_000;   // she holds gigabytes; let go of her after half an hour without a word
export const STARTING = 'Elinor is starting. Ask again in a minute or two.';

/** the node to run her with: the computer's own, else this program run as node */
function nodeHere() {
  const own = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].find((p) => fs.existsSync(p));
  return own ? { bin: own, env: {} } : { bin: process.execPath, env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
}
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

/** what her door streams back, one JSON object a line, as the text one reply shows. The kinds are those of her own page (page.html). */
export function replyOf(lines) {
  const out = []; let tale = '';
  for (const r of lines) {
    if (r.reading || 'looking' in r || r.begin) continue;
    if (r.found) out.push(foundText(r.found));
    else if (r.offer) out.push('I could look on the web, but the button for that is not in this chat yet.');
    else if (r.answer && r.answer.text) out.push(`${r.answer.text}\n\nFrom: ${r.answer.from}`);
    else if (r.answer || r.note || r.error) out.push(String((r.answer && r.answer.gap) ?? r.note ?? r.error));
    else if (r.gap) out.push(`I stopped: ${r.gap}`);
    else if (r.text) tale += (tale ? (r.para ? '\n\n' : ' ') : '') + r.text;
  }
  if (tale) out.unshift(tale);
  return out.join('\n\n').trim();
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

export function makeElinorChat({ find = () => findInstance(), spawn = nodeSpawn, get = fetch, waitMs = 45_000, idleMs = IDLE_MS } = {}) {
  let door = null, child = null, idle = null, talk = randomUUID(), last = '';
  const close = () => { clearTimeout(idle); if (child) child.kill(); child = null; door = null; };
  const touch = () => { clearTimeout(idle); idle = setTimeout(close, idleMs); idle.unref?.(); };

  async function start(inst) {
    const node = nodeHere();
    const env = { ...Object.fromEntries(PASSED.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...node.env, ELINOR_DOOR: inst.env.HL_DOOR };
    const run = (args) => spawn(node.bin, args, { cwd: inst.home, env, stdio: ['ignore', 'ignore', 'pipe'] });
    const said = (c) => { c.stderr?.on('data', (d) => { last = (last + d).slice(-600); }); return c; };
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

  return {
    close,
    /** true when there is an Elinor on this computer; asking also starts her, so the first question waits less */
    state() {
      const inst = find(); if (inst.gap) return { ok: false, why: inst.why };
      if (!door) up(inst).catch(() => {});
      return { ok: true, elinor: true, ready: !!door };
    },
    newTalk() { talk = randomUUID(); },
    async say(message) {
      const inst = find(); if (inst.gap) return { handled: false, text: `Elinor is not here: ${inst.why}.` };
      if (!door) {
        let timer; const wait = new Promise((r) => { timer = setTimeout(r, waitMs, null); });
        try { if (!(await Promise.race([up(inst), wait]))) return { handled: false, text: STARTING }; }
        catch (e) { return { handled: false, text: e.message }; }
        finally { clearTimeout(timer); }
      }
      touch();
      let r, body;
      try {
        r = await get(door + '/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: talk, text: message }) });
        body = await r.text();
      } catch {
        close();   // her door went down in the middle (it can run out of memory reading the library): the next message starts her again
        return { handled: false, text: 'Elinor stopped while working on that. Your next message starts her again.' };
      }
      if (!r.ok) return { handled: false, text: `Elinor answered ${r.status}.` };
      const lines = body.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
      touch();
      return { handled: true, text: replyOf(lines) || failed || 'Elinor said nothing.' };
    },
  };
}

/** the routes, for serve.mjs: GET /reader/api/state, POST /reader/api/new, POST /reader/api/chat ({ message, attached }). True when the request was one of them. */
export async function readerRoute(req, res, u, chat, say, { bodyMax = 1_000_000 } = {}) {
  if (u.pathname === '/reader/api/state' && req.method === 'GET') { const s = chat.state(); say(res, s.ok ? 200 : 404, s); return true; }
  if (req.method !== 'POST' || (u.pathname !== '/reader/api/new' && u.pathname !== '/reader/api/chat')) return false;
  if (!String(req.headers['content-type']).includes('application/json')) { say(res, 415, { error: 'json only' }); return true; }
  let body = ''; for await (const c of req) { body += c; if (body.length > bodyMax) { say(res, 413, { error: 'too long' }); return true; } }
  let m; try { m = JSON.parse(body || '{}'); } catch { say(res, 400, { error: 'not json' }); return true; }
  if (u.pathname === '/reader/api/new') { chat.newTalk(); say(res, 200, { ok: true }); return true; }
  if (m.attached) { say(res, 200, { ok: true, handled: false, text: '' }); return true; }   // typed gap above
  try { say(res, 200, await chat.say(String(m.message || '').slice(0, 8000))); }
  catch (e) { say(res, 200, { handled: false, text: `Elinor could not answer: ${e.message}` }); }
  return true;
}
