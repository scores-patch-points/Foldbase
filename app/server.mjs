// server.mjs: a real server PROJECTED from the EOT. It is not an orchestrator — it is a peer with a mouth and an eye. It reads the pharos, folds it into
// tables, notes and files, and answers HTTP. What it answers, to whom, and what protects its webhooks is in connect/api.mjs; GET /openapi.json describes it.
//
//   node app/server.mjs --dir /var/lib/eodb --passphrase "$PW" --port 8852
//
//   Everything under /api needs a lease (Authorization: Bearer fbl_...). The person gives one while this runs:  foldbase lease --dir <dir> --agent NAME --for 2h
//   --write                      also create tables, add and update rows, write notes, add files, publish forms, make links
//   --host 0.0.0.0               (or EODB_HOST) open it to the network. By default only this computer is answered: the token travels in plain HTTP,
//                                and webhooks are not behind it
//   --allow-host <name,...>      host names to answer besides localhost and bare IP addresses
//   --allow-origin <url,...>     web pages allowed to call it
//   --webhook-secret <s>         (or FOLDBASE_WEBHOOK_SECRET) webhooks must carry it;  --no-webhooks turns them off;  --webhook-any-path records
//                                posts to paths no automation listens on, as before
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiServer, apiOptions } from './connect/api.mjs';
import { bridgeTokenFor } from './connect/guard.mjs';
import { Session, yes } from './connect/session.mjs';
import { makeKeeper, judgeFrom } from './connect/keeper.mjs';
import { openSpace } from './engine.mjs';
import { recordAsks } from './infer.mjs';
import { fsBackend } from './fs-backend.mjs';
import { savedChoice, torFlags } from './tor.mjs';
import { stay } from './local/stay.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** build an HTTP server over an open space. `ctx` is passed through to automation runs (e.g. { fetch }). The token it asks for is `options.token`, or
 *  one made here and left on the server as `.apiToken`. `options.write` allows changes; `options.settings` is what connect/session.mjs takes. */
export function createServer(space, ctx = {}, { write = false, settings = {}, ...options } = {}) {
  return apiServer(Session.around(space, { who: 'API', ...settings, write }), { ctx, ...options });
}

// ---- CLI --------------------------------------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2); const flags = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); const nxt = argv[i + 1]; if (nxt === undefined || nxt.startsWith('--')) flags[k] = true; else { flags[k] = nxt; i++; } } }
  const dir = flags.dir || process.env.EODB_DIR || '.';
  const passphrase = flags.passphrase || process.env.EODB_PASSPHRASE;
  if (!passphrase) { console.error('server needs a passphrase (--passphrase or $EODB_PASSPHRASE)'); process.exit(2); }
  // this server does not keep to Tor, so it takes no Tor flag, and does not open a directory whose node is Tor only (headless.mjs)
  try { const asked = torFlags(argv); if (asked.mode || asked.socks) throw new Error('server.mjs has no Tor support: only app/headless.mjs does. Nothing was started.'); if (savedChoice(dir)?.mode === 'only') throw new Error(`${dir} belongs to a Tor only node: this server would connect directly. Run app/headless.mjs there, or say --tor off to it first.`); } catch (e) { console.error(e.message); process.exit(2); }
  await stay({ script: 'server.mjs', root: path.join(here, '..'), dir });   // the newest version, by itself; --no-update keeps this one
  const cells = JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'pharos', 'cells.json'), 'utf8'));
  const names = JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'node-names.json'), 'utf8'));
  const routes = (flags.routes ? String(flags.routes).split(',') : []).map((r) => r.trim()).filter(Boolean);
  const space = await openSpace({ commons: true, redundancy: true, holdEverything: true, name: flags.name || 'eodb', backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells, names, passphrase, join: flags.join || undefined, autosync: true, syncMs: Number(flags['sync-ms'] || 5000), idlePace: !!flags['idle-pace'] });

  // become part of the sync mesh: a founder shares (announcing routes), a guest already joined. Either way the server stays in sync.
  const relayKey = flags['relay-key'] || process.env.EODB_RELAY_KEY;   // for a relay that lets only its owner start a box (box.mjs): the first one in --routes
  if (relayKey) for (const r of routes) if (await space.setRelayKey(r, relayKey)) break;
  if (space.role !== 'guest' && routes.length) { const link = await space.share({ routes }); process.stdout.write(JSON.stringify({ role: space.role, link }) + '\n'); }
  else process.stdout.write(JSON.stringify({ role: space.role, peers: space.peers() }) + '\n');

  const port = Number(flags.port || 8852), host = String(flags.host || process.env.EODB_HOST || '127.0.0.1');   // this computer only, unless asked (as serve.mjs)
  const api = await apiOptions(flags, dir);
  const write = !!flags.write || yes(process.env.FOLDBASE_WRITE), e = process.env;
  // where links, forms and files come from (connect/session.mjs)
  const ctx = { bridgeToken: bridgeTokenFor };   // so an email automation run here is let through serve.mjs's door
  const keeper = await makeKeeper(new Session({ space, dir, passphrase }), { judge: judgeFrom(e, (s) => process.stderr.write(`judge: ${s}\n`)), log: (s) => process.stderr.write(`ai: ${s}\n`) });
  await keeper.listen({ idleMs: 0 });
  recordAsks((row) => keeper.journal.write(row));   // a model an automation asks
  const server = createServer(space, ctx, { ...api, write, settings: { relay: e.FOLDBASE_RELAY, appUrl: e.FOLDBASE_APP_URL, inbox: { server: e.FOLDBASE_INBOX_SERVER, token: e.FOLDBASE_INBOX_TOKEN }, filesDir: e.FOLDBASE_FILES_DIR, dir, passphrase }, ask: (...a) => keeper.ask(...a, 'http') });
  server.listen(port, host, () => console.log(`eodb projection server on http://${host}:${server.address().port} (${write ? 'reads and writes' : 'read-only, plus webhooks'}; answers only a lease; description at /openapi.json)`));

  // optional: this peer also acts as a worker — sync, claim due triggers / unhandled events, run, publish.
  if (flags.worker) {
    const { workerPass } = await import('./worker.mjs');
    const ms = Number(flags['worker-ms'] || 30_000);
    const pass = async () => { try { const r = await workerPass(space, ctx); if (r.poll.length || r.events.length || r.errors.length) process.stdout.write(JSON.stringify({ pass: r }) + '\n'); } catch (e) { process.stderr.write('worker pass: ' + (e && e.message || e) + '\n'); } };
    await pass();
    setInterval(pass, ms);
  }

  const stop = async () => { server.close(); keeper.close(); await Promise.race([space.settle().catch(() => {}), new Promise((r) => setTimeout(r, 30_000))]); space.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
if (process.argv[1] && process.argv[1].endsWith('server.mjs')) main();
