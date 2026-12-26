#!/usr/bin/env node
// cli.mjs: the app from a shell, with no browser and no assistant. The same operations the MCP server and the HTTP API have (tools.mjs), and the few
// things only the person who made a space should do: see the linked devices and cut one off.
//
//   npx -y -p github:scores-patch-points/Foldbase foldbase help
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, yes } from './session.mjs';
import { callTool, TOOLS } from './tools.mjs';
import { Refused, addFile } from './data.mjs';
import { apiServer, apiOptions } from './api.mjs';
import { bridgeTokenFor } from './guard.mjs';
import { buildSite } from '../publish-site.mjs';
import { stay } from '../local/stay.mjs';

const HELP = `foldbase: a Foldbase space from the command line.

  foldbase status                          what is here
  foldbase create [--name N] [--relay URL] --write
                                           a new space (with a relay, other devices can open it)
  foldbase join [LINK]                     open an existing one (or FOLDBASE_LINK)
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
  foldbase serve [--port 8852] [--host 127.0.0.1] [--write] [--relay URL] [--no-auth] [--allow-host NAME] [--allow-origin URL]
                                           [--webdav] [--no-update]
                                           (it keeps itself at the newest version; --no-update stays on this one)
  foldbase safety [--copies N] [--horizon DAYS]
                                           am I safe to go offline: per-file copies, what is held where, why anything is at risk
  foldbase repack [--evict] [--horizon DAYS] [--prune] --write
                                           rotate the epoch, verify, evict the cold, report the four numbers (prune deferred on shared spaces unless --prune)
  foldbase shred HASH --write             true deletion: tombstone everywhere, destroy keys and copies here, audit what the log still names
                                           the HTTP API (token in <folder>/api-token; description at /openapi.json).
                                           Webhooks are taken only with --write
                                           --webdav also serves the space files as a mountable volume:
                                           Finder > Go > Connect to Server with the printed URL, then any
                                           program opens them; reads stream, saves weave new versions.

  --dir FOLDER   where this computer keeps the space (default ~/.foldbase/spaces/default, or one per FOLDBASE_LINK)
  --write        allow changes (or FOLDBASE_WRITE=1)
Secrets come from the environment: FOLDBASE_LINK, FOLDBASE_PASSPHRASE, FOLDBASE_RELAY_KEY, FOLDBASE_INBOX_TOKEN, FOLDBASE_TOKEN.`;

const SWITCHES = new Set(['write', 'edit', 'no-auth', 'no-webhooks', 'webhook-any-path', 'help', 'webdav', 'evict', 'no-update']);
function parse(argv) {
  const flags = {}, words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { words.push(a); continue; }
    const k = a.slice(2);
    if (SWITCHES.has(k)) flags[k] = true; else { if (argv[i + 1] === undefined) throw new Refused(`--${k} needs a value`); flags[k] = argv[++i]; }
  }
  return { flags, words };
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

export async function run(argv, { env = process.env, out = (v) => process.stdout.write(`${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}\n`) } = {}) {
  const { flags, words } = parse(argv), [command = 'help', ...rest] = words;
  if (flags.help || command === 'help') return out(HELP);
  if (command === 'tools') return out(TOOLS.map((t) => ({ name: t.name, changes: !!t.write, description: t.description, takes: Object.keys(t.inputSchema.properties), needs: t.inputSchema.required || [] })));

  const write = !!flags.write || yes(env.FOLDBASE_WRITE);
  // a server left running keeps the files too, as server.mjs does; an assistant or a one-off command fetches what it reads
  const session = Session.fromEnv(env, { write, who: command === 'serve' ? 'API' : 'Command line', holdEverything: command === 'serve', ...(flags.dir ? { dir: flags.dir } : {}), ...(flags.relay ? { relay: flags.relay } : {}) });
  if (command === 'serve') {
    // left running, it keeps itself at the newest version (local/stay.mjs); --no-update keeps this one
    if (!flags['no-update'] && env === process.env) { fs.mkdirSync(session.dir, { recursive: true, mode: 0o700 }); await stay({ script: 'connect/cli.mjs', root: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), dir: session.dir }); }
    return serve(session, flags, env, out);
  }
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
      const link = rest[0] || session.o.link;
      if (!link) throw new Refused('give the link, or set FOLDBASE_LINK');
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
      return out(await callTool(session, name, args));
    }
    if (command === 'places' || command === 'add-place' || command === 'drop-place') {
      if (!session.hasSpace()) throw new Refused('there is no space here');
      const route = rest[0];
      if (command !== 'places') {
        if (!route) throw new Refused('which route? such as relay:https://relay.example');
        allowed();
        const space = await maker(); allowed();
        if (command === 'add-place') await space.addRoute(route); else await space.removeRoute(route);
      }
      const space = await session.fresh();
      await space.syncOnce();
      return out({ places: space.routeList().map((r) => ({ route: r.uri, answered: r.ok, error: r.error || null })) });
    }
    if (command === 'add-file') {
      if (!rest[0]) throw new Refused('which file?');
      allowed();
      const space = await session.fresh(); allowed();
      const added = await addFile(space, { name: path.basename(rest[0]), bytes: new Uint8Array(fs.readFileSync(rest[0])), database: flags.database });
      session.nameMe();
      return out({ ...added, ...(await session.saved()) });
    }
    if (command === 'site') {
      // not a tool, so callTool never sees it: a lease releases space_overview and query only (leased.mjs), and this would hand out page titles and text
      if (session.o.leaseFile) throw new Refused('a lease releases space_overview and query only: the public site is the owner\'s to write', 403);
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
      if (!rest[0]) throw new Refused('which file? give its content hash');
      allowed();
      const space = await session.fresh(); allowed();
      const done = await space.shred(String(rest[0]));
      session.nameMe();
      return out({ ...done, ...(await session.saved()) });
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

async function serve(session, flags, env, out) {
  // a webhook writes to the space, so here it needs --write like any other change. (server.mjs, which people already run, takes them without.)
  const api = { ...(await apiOptions(flags, session.dir, env)), webhooksNeedWrite: true, ctx: { bridgeToken: (url) => bridgeTokenFor(url, env) } };
  // WebDAV hands out the files themselves, past the lease (leased.mjs)
  if (flags.webdav !== undefined && session.o.leaseFile) throw new Refused('a lease releases space_overview and query only: --webdav would hand out the files', 403);
  const server = apiServer(session, api);
  const port = Number(flags.port || 8852), host = String(flags.host || '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  out({ listening: `http://${host}:${server.address().port}`, changes_allowed: !!session.o.write, token: api.auth ? api.tokenFile || 'FOLDBASE_TOKEN' : 'NONE: anything that can reach it can use it', description: '/openapi.json', ...(session.hasSpace() ? {} : { space: 'none yet: POST /api/space' }) });
  if (session.hasSpace()) session.one(() => session.get()).catch((e) => process.stderr.write(`foldbase: ${e.message}\n`));
  let webdav = null;
  if (flags.webdav !== undefined && session.hasSpace()) {
    const space = await session.get();
    webdav = await space.serveFiles({ port: flags.webdav === true ? 0 : Number(flags.webdav) || 0 });
    out({ webdav: webdav.webdav + '/', mount: 'Finder > Go > Connect to Server with the URL above, then open files from the mounted volume' });
  }
  const stop = async () => { server.closeAllConnections(); server.close(); if (webdav) { try { await webdav.close(); } catch (e) {} } await session.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return server;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2)).catch((e) => { process.stderr.write(`foldbase: ${e.name === 'Refused' ? e.message : e.stack || e}\n`); process.exit(1); });
}
