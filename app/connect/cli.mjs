#!/usr/bin/env node
// cli.mjs: the app from a shell, with no browser and no assistant. The same operations the MCP server and the HTTP API have (tools.mjs), and the few
// things only the person who made a space should do: see the linked devices and cut one off.
//
//   npx -y -p github:scores-patch-points/Foldbase foldbase help
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, yes, toRoute } from './session.mjs';
import { makeKeeper, doorOf, askKeeper, judgeFrom, journalOf, journalFile } from './keeper.mjs';
import { pick } from '../hyphae/ai-journal.mjs';
import { aiDoor } from '../local/ai-login.mjs';
import { callTool, TOOLS } from './tools.mjs';
import { Refused, addFile } from './data.mjs';
import { apiServer, apiOptions } from './api.mjs';
import { bridgeTokenFor } from './guard.mjs';
import { buildSite } from '../publish-site.mjs';
import { recordAsks } from '../infer.mjs';
import { stay } from '../local/stay.mjs';
import { vetRoute, hostsOf } from '../route-policy.mjs';
import { failed } from '../cli-start.mjs';

const HELP = `foldbase: a Foldbase space from the command line.

  foldbase status                          what is here
  foldbase create [--name N] [--relay URL] --write
                                           a new space (with a relay, other devices can open it)
  foldbase join                            open an existing one: asks for words, then the link
  foldbase link [--edit] --write           a link that opens it elsewhere (view only unless --edit)
  foldbase tools                           the operations and what each takes
  foldbase call TOOL ['{json}' | -]        run one (- reads the JSON from standard input); changes need --write
  foldbase add-file PATH [--database D] --write
  foldbase site FOLDER                     write your public website (only pages you made public in the app) as a
                                           folder GitHub Pages can serve
  foldbase devices                         the devices linked to a space made here
  foldbase cut-off DEVICE-ID --write       cut one off: it gets nothing new, and links made before stop working
  foldbase places                          the ways this space travels (relays and so on) and whether each answered
  foldbase add-place ROUTE --write         add another, such as relay:https://relay.example (maker only). Devices already
                                           linked learn it from the log, unless it is a private or local address
  foldbase drop-place ROUTE --write        stop using one (never the last)
  foldbase serve [--port 8852] [--host 127.0.0.1] [--write] [--relay URL] [--allow-host NAME] [--allow-origin URL] [--no-update]
                                           the HTTP API, for callers with a lease (description at /openapi.json).
                                           Webhooks are taken only with --write
                                           (it keeps itself at the newest version; --no-update stays on this one)
  foldbase safety [--copies N] [--horizon DAYS]
                                           am I safe to go offline: per-file copies, what is held where, why anything is at risk
  foldbase repack [--evict] [--horizon DAYS] [--prune] --write
                                           rotate the epoch, verify, evict the cold, report the four numbers (prune deferred on shared spaces unless --prune)
  foldbase shred FILE --write              true deletion of a file (its id, exact name or hash): tombstone everywhere,
                                           destroy keys and copies here, audit what the log still names

AIs see only what a lease and the gate let out, and each look is written down first:
  foldbase unlock [--idle MINUTES]         open this Foldbase to leased AIs; it locks after 15 minutes unasked, or Ctrl-C
  foldbase lock                            close it now
  foldbase lease --agent NAME --for 2h [--purpose WORDS] [--mode gated|sealed] [--open-field Table.Field, or Database.Table.Field]
                                           a lease for one AI. Shown once
  foldbase leases                          the leases
  foldbase end-lease NAME|ID               end one now
  foldbase audit [--assistant NAME] [--since DAY] [--until DAY] [--json] [--check]
                                           what each AI was shown, and whether the record is whole. What was asked in the app
                                           shows once the app has been open here while this is unlocked
  foldbase audit --set-aside               start a new record beside a damaged one
  foldbase protect                         lock a folder made before this, with words of yours
  foldbase reader install|remove           the name reader free text needs before an AI sees any of it (about 560 MB)
  foldbase ai run -- COMMAND               start an AI tool that cannot open Foldbase's folders (macOS)
  foldbase ai login [--remove] [--dry-run] give AIs a login of their own (macOS). --vault: also the vault, where this copy has it

  --dir FOLDER   where this computer keeps the space (default ~/.foldbase/spaces/default, or one per FOLDBASE_LINK)
  --write        allow changes (or FOLDBASE_WRITE=1)
Anything that shows what is in the space asks for your words at the terminal, each time.
Secrets come from the environment: FOLDBASE_LINK, FOLDBASE_RELAY_KEY, FOLDBASE_INBOX_TOKEN, and FOLDBASE_PASSPHRASE for a server nobody sits at.`;

const SWITCHES = new Set(['write', 'edit', 'no-auth', 'no-webhooks', 'webhook-any-path', 'help', 'evict', 'prune', 'no-update', 'json', 'check', 'set-aside', 'remove', 'dry-run', 'yes', 'vault']);
const VALUES = new Set(['name', 'relay', 'dir', 'database', 'port', 'host', 'allow-host', 'allow-origin', 'webhook-secret', 'copies', 'horizon', 'agent', 'for', 'purpose', 'mode', 'open-field', 'assistant', 'since', 'until', 'idle', 'login']);
function parse(argv) {
  const flags = {}, words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { flags.help = true; continue; }
    if (!a.startsWith('--')) { words.push(a); continue; }
    const k = a.slice(2);
    if (SWITCHES.has(k)) flags[k] = true;
    else if (VALUES.has(k)) { const v = argv[i + 1]; if (v === undefined || (v.startsWith('--') && (SWITCHES.has(v.slice(2)) || VALUES.has(v.slice(2))))) throw new Refused(`--${k} needs a value`); ++i; if (k === 'open-field') (flags[k] ||= []).push(v); else flags[k] = v; }
    else throw new Refused(`there is no option --${k}. \`foldbase help\` lists them`);
  }
  return { flags, words };
}

// a route as printed: without the token some carry after # (a mailbox's opens the space's room there), or a tag after ?
const shown = (uri) => String(uri).split('#')[0].split('?')[0];
// a place as the person types it -> a route this space can use, or Refused
function placeRoute(text) {
  const s = String(text).trim(), scheme = /^([a-z]+):/.exec(s)?.[1];   // regex-ok: a route's scheme, not language
  if (scheme === 'https' || scheme === 'http') return toRoute(s);
  if (!scheme) throw new Refused('that is not a place. Give one such as relay:https://relay.example');
  const v = vetRoute(s, { origin: 'log', trusted: hostsOf([s]) });   // the maker chose it, so an address on this network is allowed
  if (!v.ok) throw new Refused(`that is not a place this space can use: ${v.why}`);
  return s;
}

// The public site into a folder. Everything in a folder that gets uploaded becomes public, so one holding other things is refused;
// only this site's own files are written or removed.
const FRESH_REPO = new Set(['.git', '.gitignore', 'README.md', 'LICENSE', 'CNAME']);
function writeSite(site, folder) {
  const dir = path.resolve(folder), there = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  if (!there.includes('.nojekyll') && there.some((f) => !FRESH_REPO.has(f))) throw new Refused(`${dir} has other files in it, and everything you upload from it becomes public. Give an empty folder`);
  if (there.includes('.nojekyll')) for (const f of site.remove) fs.rmSync(path.join(dir, f), { force: true });   // only from a folder this wrote before
  const kept = site.domainHeld ? { domain_left_alone: site.domainHeld } : {};   // only a device that is not the owner's has named a domain: the CNAME in place is neither written nor removed
  if (!site.files.length) return { folder: dir, pages: [], removed: site.remove, held_back: site.left, ...kept, note: site.left.length ? 'Nothing was written. held_back says why.' : 'No page is public. Unpublish the site on GitHub to take it down.' };
  fs.mkdirSync(dir, { recursive: true });
  if (!site.domain && !site.domainHeld) fs.rmSync(path.join(dir, 'CNAME'), { force: true });
  for (const f of site.files) fs.writeFileSync(path.join(dir, f.path), f.text);
  const mine = new Set([...site.files.map((f) => f.path), '.git']);
  const also = fs.readdirSync(dir).filter((f) => !mine.has(f));
  return { folder: dir, domain: site.domain || null, pages: site.pages.map((p) => ({ title: p.title, file: p.file })), removed: site.remove, held_back: site.left, ...kept, ...(also.length ? { also_in_folder: also } : {}) };
}

export async function run(argv, { env = process.env, out = (v) => process.stdout.write(`${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}\n`), ask = askWords } = {}) {
  const split = argv[0] === 'ai' ? argv.indexOf('--') : -1, after = split >= 0 ? argv.slice(split + 1) : [];
  const { flags, words } = parse(split >= 0 ? argv.slice(0, split) : argv), [command = 'help', ...rest] = words;
  if (flags.help || command === 'help') return out(HELP);
  if (command === 'serve' && flags.port !== undefined && !(/^\d+$/.test(flags.port) && Number(flags.port) <= 65535)) throw new Refused('--port takes a number from 0 to 65535');   // regex-ok: a port number
  if (command === 'tools') return out(TOOLS.map((t) => ({ name: t.name, changes: !!t.write, description: t.description, takes: Object.keys(t.inputSchema.properties), needs: t.inputSchema.required || [] })));

  if (command === 'reader') return reader(rest[0], { env, out });
  if (command === 'ai') return (await import('./ai-run.mjs')).aiCommand(rest, after, flags, { env, out });

  const write = !!flags.write || yes(env.FOLDBASE_WRITE);
  // a server left running keeps the files too, as server.mjs does; an assistant or a one-off command fetches what it reads
  const session = Session.fromEnv(env, { write, who: command === 'serve' ? 'API' : 'Command line', noSpace: 'make one with `foldbase create --write`, or open one with `foldbase join LINK`', holdEverything: command === 'serve', ...(flags.dir ? { dir: flags.dir } : {}), ...(flags.relay ? { relay: flags.relay } : {}) });
  if (command === 'serve') {
    // left running, it keeps itself at the newest version (local/stay.mjs); --no-update keeps this one
    if (!flags['no-update'] && env === process.env) { fs.mkdirSync(session.dir, { recursive: true, mode: 0o700 }); await stay({ script: 'connect/cli.mjs', root: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), dir: session.dir }); }
    if (session.keeping() === 'locked') await person(session, ask);
    return serve(session, flags, env, out);
  }
  if (['lock', 'lease', 'leases', 'end-lease'].includes(command)) return keeping(command, rest, flags, session, { out, ask });
  // everything below shows what is in the space, or changes it: the person's words, typed now. A key in the environment or in a file is not a person.
  if (!(command === 'status' && !session.hasSpace())) await person(session, ask, { protecting: command === 'protect' });
  if (command === 'protect') { await session.close(); return out({ locked: session.dir, note: 'Only your words open it now, and nobody can get them back for you. A backup made before today may still hold the old key.' }); }
  if (command === 'unlock') return unlock(session, flags, env, out);
  if (command === 'audit') return audit(session, flags, out);
  const allowed = () => { const no = session.writeRefusal(); if (no) throw new Refused(no, 403); };
  const maker = async () => { const space = await session.fresh(); if (space.role === 'guest') throw new Refused('only the computer or device that made this space manages its devices'); return space; };
  try {
    if (command === 'status') {
      if (!session.hasSpace()) return out({ space: null, folder: session.dir });
      const overview = await callTool(session, 'space_overview');
      return out({ folder: session.dir, made_here: session.space.role !== 'guest', ...overview });
    }
    if (command === 'create') return out(await callTool(session, 'create_space', { name: flags.name }));
    if (command === 'join') {
      const link = rest[0] || session.o.link || String(await ask('Paste the link')).trim();   // typed here, it is in no shell history
      if (!link) throw new Refused('give the link');
      // a link from the settings opens its own folder; one typed here goes where the space would be kept
      if (!session.o.link) return out(await callTool(session, 'join_space', { link }));
      return out(await callTool(session, 'space_overview'));
    }
    if (command === 'link') return out(await callTool(session, 'get_link', { access: flags.edit ? 'edit' : 'view' }));
    if (command === 'call') {
      const [name, given] = rest;
      if (!name) throw new Refused('which tool? `foldbase tools` lists them');
      const text = given === '-' ? fs.readFileSync(0, 'utf8') : given || '{}';
      let args; try { args = JSON.parse(text); } catch { throw new Refused('the arguments are not JSON'); }
      return out(await callTool(session, name, args, { shell: true }));
    }
    if (command === 'places' || command === 'add-place' || command === 'drop-place') {
      if (!session.hasSpace()) throw new Refused('there is no space here');
      const route = rest[0];
      if (command !== 'places') {
        if (!route) throw new Refused('which route? such as relay:https://relay.example');
        allowed();
        const space = await maker(); allowed();
        if (command === 'add-place') await space.addRoute(placeRoute(route));
        else {
          const have = space.routeList().map((r) => r.uri).find((u) => u === route || shown(u) === shown(route));
          if (!have) throw new Refused(`there is no place "${shown(route)}" here. \`foldbase places\` lists them`);
          await space.removeRoute(have);
        }
      }
      const space = await session.fresh();
      await space.syncOnce();
      return out({ places: space.routeList().map((r) => ({ route: shown(r.uri), answered: r.ok, error: r.error || null })) });
    }
    if (command === 'add-file') {
      if (!rest[0]) throw new Refused('which file?');
      allowed();
      if (!fs.existsSync(rest[0])) throw new Refused(`there is no file ${rest[0]}`);
      if (fs.statSync(rest[0]).isDirectory()) throw new Refused(`${rest[0]} is a folder; give one file`);
      const space = await session.fresh(); allowed();
      const added = await addFile(space, { name: path.basename(rest[0]), bytes: new Uint8Array(fs.readFileSync(rest[0])), database: flags.database });
      session.nameMe();
      return out({ ...added, ...(await session.saved()) });
    }
    if (command === 'site') {
      if (!rest[0]) throw new Refused('which folder?');
      const space = await session.fresh();
      return out(writeSite(buildSite(space.view(), space.owner()), rest[0]));
    }
    if (command === 'safety') {
      const space = await session.fresh();
      const copies = flags.copies === undefined ? undefined : Number(flags.copies);
      const horizonDays = flags.horizon === undefined ? undefined : Number(flags.horizon);
      if (copies !== undefined && !(copies >= 1)) throw new Refused('--copies takes a number 1 or more');
      if (horizonDays !== undefined && !(horizonDays >= 0)) throw new Refused('--horizon takes days 0 or more');
      return out(await space.safety({ ...(copies === undefined ? {} : { copies }), ...(horizonDays === undefined ? {} : { horizonDays }) }));
    }
    if (command === 'repack') {
      allowed();
      const space = await session.fresh(); allowed();
      const horizonDays = flags.horizon === undefined ? undefined : Number(flags.horizon);
      if (horizonDays !== undefined && !(horizonDays >= 0)) throw new Refused('--horizon takes days 0 or more');
      const report = await space.repack({ evict: !!flags.evict, ...(horizonDays === undefined ? {} : { horizonDays }), ...(flags.prune ? { prune: true } : {}) });
      session.nameMe();
      return out({ ...report, ...(await session.saved()) });
    }
    if (command === 'shred') {
      if (!rest[0]) throw new Refused('which file? give its id, exact name or content hash');
      allowed();
      return out(await callTool(session, 'shred', { hash: String(rest[0]) }, { shell: true }));
    }
    if (command === 'devices') {
      const space = await maker();
      return out({ devices: space.devices().map((d) => ({ id: d.id, name: d.name || d.device || '', access: d.mirror ? 'view only' : 'can edit', ...(d.assistant ? { assistant: true } : {}) })) });
    }
    if (command === 'cut-off') {
      allowed();
      const space = await maker(), d = space.devices().find((x) => x.id === rest[0]);
      if (!d) throw new Refused('give a device id from `foldbase devices`');
      const done = await space.removeDevices([d.pub]);
      return out({ cut_off: d.id, removed: done.removed, still_linked: done.kept, note: 'It keeps what it already had. Links and codes made before no longer work.', ...(await session.saved()) });
    }
    throw new Refused(`there is no command "${command}". \`foldbase help\` lists them`);
  } finally { await session.close(); }
}

/** the person's words, typed at the terminal and not shown. A program with no terminal gets no further. */
export async function askWords(prompt) {
  let fd; try { fd = fs.openSync('/dev/tty', 'r+'); } catch { throw new Refused('this needs a person at the terminal', 401); }
  const { spawnSync } = await import('node:child_process'), quiet = (on) => spawnSync('/bin/stty', [on ? '-echo' : 'echo'], { stdio: [fd, 'ignore', 'ignore'] });
  try {
    fs.writeSync(fd, `${prompt}: `); quiet(true);
    const got = [], one = Buffer.alloc(1);
    while (fs.readSync(fd, one, 0, 1, null) === 1 && one[0] !== 10 && one[0] !== 13) got.push(one[0]);
    fs.writeSync(fd, '\n'); return Buffer.from(got).toString('utf8');
  } finally { quiet(false); fs.closeSync(fd); }
}
const newWords = async (ask) => { const words = await ask('Choose words to lock this Foldbase with'); if (await ask('Once more') !== words) throw new Refused('those were not the same'); return words; };
async function person(session, ask, { protecting = false } = {}) {
  const how = session.keeping();
  if (protecting) return session.protect(await newWords(ask));
  if (how === 'open') throw new Refused('the key to this Foldbase lies open on this computer. Run `foldbase protect` once: it locks it with words of yours', 401);
  if (how === 'none') { if (!session.o.passphrase) session.o.words = await newWords(ask); return; }
  const words = await ask('Your words');
  if (how === 'given' && !session.o.passphrase) {   // a node's or a server's folder (headless.mjs, server.mjs): its passphrase, typed
    session.o.passphrase = words; try { await session.get(); return; } catch { throw new Refused('those are not the words', 401); }
  }
  if (!session.provedBy(words)) throw new Refused('those are not the words', 401);
  session.o.words = words;
}
const UNIT = { m: 60e3, h: 3600e3, d: 86400e3 };
const lasting = (s) => { const u = String(s).slice(-1), n = Number(String(s).slice(0, -1)); if (!UNIT[u] || !(n > 0)) throw new Refused('--for takes a length such as 30m, 2h or 7d'); return n * UNIT[u]; };
async function keeping(command, rest, flags, session, { out, ask }) {
  const door = doorOf(session.dir);
  if (command === 'lock') return out(await askKeeper(door, { op: 'lock' }));
  if (command === 'lease' && !flags.agent) throw new Refused('who is it for? --agent NAME');
  if (command === 'end-lease' && !rest[0]) throw new Refused('which? `foldbase leases` lists them');
  const expires = command === 'lease' ? Date.now() + lasting(flags.for) : 0, words = await ask('Your words');
  if (command === 'leases') return out(await askKeeper(door, { op: 'leases', words }));
  if (command === 'end-lease') return out({ ended: await askKeeper(door, { op: 'end', words, which: rest[0] }) });
  return out(await askKeeper(door, { op: 'lease', words, agent: flags.agent, purpose: flags.purpose, mode: flags.mode, expires, fields: flags['open-field'] }));
}
const toErr = (s) => process.stderr.write(`foldbase: ${s}\n`);
async function reader(what, { env, out }) {
  const { installReader, removeReader, SIZE } = await import('../local/ai-reader.mjs');
  if (what === 'remove') return out(removeReader({ env }));
  if (what !== 'install') throw new Refused('foldbase reader install, or foldbase reader remove');
  toErr(`the name reader: ${SIZE}, from pypi.org and spaCy's releases on GitHub`);
  try { return out(await installReader({ env })); } catch (e) { throw new Refused(`the name reader is not here: ${e.message}`); }
}
async function unlock(session, flags, env, out) {
  const minutes = flags.idle === undefined ? 15 : Number(flags.idle);
  if (!(minutes > 0 && minutes <= 24 * 60)) throw new Refused('--idle takes minutes, up to a day');
  const judge = judgeFrom(env, toErr), keeper = await makeKeeper(session, { judge, log: toErr });
  return new Promise((done, no) => {
    const stop = async () => { keeper.close(); await session.close(); out({ locked: true }); done(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    const shared = aiDoor();
    keeper.listen({ doors: [doorOf(session.dir), ...(shared ? [shared] : [])], idleMs: minutes * 60_000, onIdle: stop, onLock: stop })
      .then(() => out({ unlocked: session.dir, locks_after_minutes: minutes, free_text: judge ? 'sealed' : 'withheld until there is a name reader: foldbase reader install' })).catch((e) => { keeper.close(); session.close(); no(e); });
  });
}
const day = (s, what) => { if (s === undefined) return undefined; const t = Date.parse(String(s).length === 10 ? `${s}T00:00:00` : s); if (Number.isNaN(t)) throw new Refused(`--${what} takes a day, such as 2027-01-31`); return t; };
async function audit(session, flags, out) {
  try {
    const space = await session.get(), journal = await journalOf(space, session.dir);
    if (flags['set-aside']) { const to = `${journalFile(session.dir)}.${Date.now()}.damaged`; fs.renameSync(journalFile(session.dir), to); await space.keepAiRecord('ai-audit', ''); return out({ set_aside: to }); }
    const { rows, problem } = await journal.check(), some = pick(rows, { assistant: flags.assistant, since: day(flags.since, 'since'), until: day(flags.until, 'until') }).sort((a, b) => a.at - b.at);
    if (flags.check) { out({ rows: rows.length, whole: !problem, ...(problem ? { problem } : {}) }); if (problem) throw new Refused(`the record was changed: ${problem}`); return; }
    if (flags.json) return out({ whole: !problem, ...(problem ? { problem } : {}), rows: some.map((r) => ({ ...r, at: new Date(r.at).toISOString() })) });
    for (const r of some) out(`${new Date(r.at).toISOString()}  ${r.agent}  ${r.door}  ${r.tool}  ${r.refused ? `refused: ${r.refused}` : `${r.released} plain, ${r.sealed} sealed, ${r.withheld} withheld${Object.keys(r.kinds).length ? ` (${Object.entries(r.kinds).map(([k, n]) => `${k} ${n}`).join(', ')})` : ''}`}`);
    out(problem ? `CHANGED: ${problem}` : `${some.length} of ${rows.length} rows. The record is whole.`);
  } finally { await session.close(); }
}

async function serve(session, flags, env, out) {
  if (session.keeping() === 'open') toErr('the key to this Foldbase lies open on this computer: run `foldbase protect` once');
  const keeper = session.hasSpace() ? await makeKeeper(session, { judge: judgeFrom(env, toErr), log: toErr }) : null;
  if (keeper) { await keeper.listen({ idleMs: 0 }); recordAsks((row) => keeper.journal.write(row)); }
  // a webhook writes to the space, so here it needs --write like any other change. (server.mjs, which people already run, takes them without.)
  const api = { ...(await apiOptions(flags, session.dir, env)), webhooksNeedWrite: true, ctx: { bridgeToken: (url) => bridgeTokenFor(url, env) }, ask: keeper && ((...a) => keeper.ask(...a, 'http')) };
  const server = apiServer(session, api);
  const port = Number(flags.port || 8852), host = String(flags.host || '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); }).catch((e) => {
    throw e.code === 'EADDRINUSE' ? new Refused(`port ${port} is already in use: stop what is using it, or give another with --port`) : e;
  });
  out({ listening: `http://${host}:${server.address().port}`, changes_allowed: !!session.o.write, callers: 'a lease (foldbase lease)', description: '/openapi.json', ...(session.hasSpace() ? {} : { space: 'none yet: foldbase create --write' }) });
  const stop = async () => { server.closeAllConnections(); server.close(); keeper?.close(); await session.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return server;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2)).catch(failed('foldbase'));
}
