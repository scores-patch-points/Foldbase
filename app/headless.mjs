// headless.mjs: run a space as a headless node — no browser, no UI, durable and encrypted at rest (passphrase), syncing over
// HTTPS routes. SSH is only for installing/starting this; the data itself moves over HTTPS (the carriers). A node founds a space
// (or joins one), then keeps syncing until stopped; its share (routes + identity) is persisted, so a restart resumes in place.
//
//   node app/headless.mjs --dir /var/lib/eodb --passphrase "$PW" --routes relay:https://relay.example      # found + share
//   node app/headless.mjs --dir /var/lib/eodb --passphrase "$PW" --join "eodb-join:1:…"                    # join an existing space
//   ... --collect [--collect-ms 15000]      empty the space's inboxes into the space (collector.mjs); add --worker to run automations on arrivals
//                                           (with --worker, a Cloudflare inbox leaves its automations to this node while it keeps visiting)
//   ... --inbox-server https://inbox.example.org --inbox-address <label>      make a webhook address (EODB_INBOX_TOKEN opens the first inbox)
//   ... --tor        this node can also reach .onion addresses, through the Tor SOCKS port on this machine (--tor-socks, default 127.0.0.1:9050)
//   ... --tor-only   every connection goes through Tor or does not happen; kept in <dir>/tor.json until --tor off (tor.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { torChoice, installTor, torUp } from './tor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const names = JSON.parse(fs.readFileSync(path.join(here, 'vendor', 'node-names.json'), 'utf8'));

const argv = process.argv.slice(2);
const flags = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); const nxt = argv[i + 1]; if (nxt === undefined || nxt.startsWith('--')) flags[k] = true; else { flags[k] = nxt; i++; } continue; }
}

const dir = flags.dir || process.env.EODB_DIR || '.';

// Tor, if this node uses it: chosen here (a flag, or what an earlier start kept in <dir>/tor.json) and nowhere else. It is installed before the rest of
// the program is even loaded, so that nothing in it can reach out another way. A choice that cannot be understood stops the node: it never runs without.
let tor;
try { tor = torChoice(argv, dir); if (tor.mode) installTor(tor); } catch (e) { console.error(e.message); process.exit(2); }
const { openSpace, parseJoin } = await import('./engine.mjs');
const { fsBackend } = await import('./fs-backend.mjs');
const { directAdapter, reticulumAdapter, lxmfAdapterVia } = await import('./tcp.mjs');
const { unreachableHere } = await import('./route-policy.mjs');
const reach = { onion: !!tor.mode, torOnly: tor.mode === 'only' };

const passphrase = flags.passphrase || process.env.EODB_PASSPHRASE;
if (!passphrase) { console.error('headless node needs a passphrase (--passphrase or $EODB_PASSPHRASE)'); process.exit(2); }
const routes = (flags.routes ? String(flags.routes).split(',') : []).map((r) => r.trim()).filter(Boolean);
const shown = (uri) => String(uri).split('#')[0].split('?')[0];   // a route as printed: without the token or tag some carry

// Tor only: what was asked for and cannot be done through Tor is refused now, by name, instead of being left out quietly
if (reach.torOnly) {
  const no = [];
  for (const f of ['lxmf-bot', 'lxmf-bridge']) if (flags[f] !== undefined) no.push(`--${f}: Tor only: the LXMF daemon sends over its own networks, not through Tor`);
  for (const r of routes) { const why = unreachableHere(r, reach); if (why) no.push(`--routes ${shown(r)}: ${why}`); }
  let linked = []; try { linked = flags.join ? parseJoin(flags.join).routes : []; } catch { /* openSpace says what is wrong with the link */ }
  if (linked.length && linked.every((r) => unreachableHere(r, reach))) no.push(...linked.map((r) => `--join, route ${shown(r)}: ${unreachableHere(r, reach)}`));
  if (no.length) { console.error([...no, 'Nothing was started.'].join('\n')); process.exit(2); }
}
if (tor.was === 'only' && tor.mode !== 'only') console.error('This node was Tor only. From now it also connects directly.');
if (tor.mode) process.stdout.write(JSON.stringify({ tor: tor.mode, socks: tor.socks }) + '\n');

const syncMs = Number(flags.syncMs || 5000);
const open = () => openSpace({
  holdEverything: true,   // an always-on node is where copies are kept
  name: flags.name || 'eodb',
  backend: fsBackend(path.join(dir, 'store')),
  blobBackend: fsBackend(path.join(dir, 'blobs')),
  cells, names, passphrase,
  join: flags.join || undefined,
  autosync: true, syncMs, reach,
  // Node-only routes: direct:tcp://host:port, reticulum:<destination hash>, lxmf:<address>?tag=<hex> (through THIS node's own LXMF daemon)
  adapters: { direct: directAdapter, reticulum: reticulumAdapter, lxmf: lxmfAdapterVia(String(flags['lxmf-bridge'] || process.env.EODB_LXMF_BRIDGE || '127.0.0.1:7772')) },
});
// a node on Tor waits for a way to the space it is joining (Tor may still be starting); without Tor, a join that finds no way stops, as before
let space = null;
while (!space) {
  try { space = await open(); }
  catch (e) {
    if (!tor.mode || e.code !== 'NO_ROUTE') throw e;
    process.stderr.write(`waiting: ${e.message}\n`);
    await new Promise((r) => setTimeout(r, syncMs));
  }
}

// A relay with an owner key (box.mjs) lets only its owner start a box: --relay-key or $EODB_RELAY_KEY, kept with this node's secrets after the first run.
// It is given to the FIRST relay in --routes and to no other: a second one may be someone else's, and holding your key it could start boxes on yours.
const relayKey = flags['relay-key'] || process.env.EODB_RELAY_KEY;
if (relayKey) for (const r of routes) if (await space.setRelayKey(r, relayKey)) break;

if (space.role !== 'guest' && routes.length) {
  const link = await space.share({ routes });
  process.stdout.write(JSON.stringify({ role: space.role, link, routes }) + '\n');
} else {
  process.stdout.write(JSON.stringify({ role: space.role, peers: space.peers() }) + '\n');
}

// optional: write one identifying entry so the exchange is visible (e.g. --note "hello from hyphae-secure")
if (flags.note) { space.append('ws+', { id: `w:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`, name: String(flags.note) }); await space.settle(); await space.syncOnce(); }

const refused = new Set();   // routes this node will not use whoever named them: each is said once
space.onStatus(() => { for (const r of space.routeList()) { const why = !refused.has(r.uri) && unreachableHere(r.uri, reach); if (why) { refused.add(r.uri); process.stdout.write(JSON.stringify({ refused: shown(r.uri), why }) + '\n'); } } });
const down = () => space.routeList().filter((r) => r.error && !r.error.startsWith('refused:')).map((r) => `${shown(r.uri)}: ${r.error}`);   // on Tor, why it is waiting
space.onStatus(() => { const s = space.report().share; if (s) process.stdout.write(JSON.stringify({ routes: s.routes, routesUp: s.routesUp, last: s.last, error: s.error, ...(tor.mode && s.error ? { why: down() } : {}), quarantined: s.quarantined, ...(s.unsynced ?{ unsynced: space.fileProblems().map((p) => `${p.name}: ${p.to === 'send' ? 'not stored on' : 'not fetched from'} ${p.where}, ${p.why}`) } : {}) }) + '\n'); });

// remote control from Sideband or any LXMF client: --lxmf-bot --bot-allow <lxmf address>[,<address>...]  (silent to everyone not on the list)
if (flags['lxmf-bot']) {
  const { startLxmfBot } = await import('./lxmf-bot.mjs');
  const bot = await startLxmfBot(space, { bridge: String(flags['lxmf-bridge'] || process.env.EODB_LXMF_BRIDGE || '127.0.0.1:7772'), allow: String(flags['bot-allow'] || '').split(',') });
  process.stdout.write(JSON.stringify({ lxmfBot: bot.address }) + '\n');
}

// Tor only, with Tor down: the passes below wait for it. A mail, a link or an automation tried now would be recorded as failed, and not tried again.
const torAway = async () => reach.torOnly && !(await torUp());

// stigmergic worker: no one schedules anything. On each pass the node syncs with its peers, claims any due poll/schedule
// trigger or unhandled webhook event, runs the automation, and publishes the run (and every node result) back as entries.
// Any number of devices can do this; the claims in the shared log are the coordination.
if (flags.worker) {
  const { workerPass } = await import('./worker.mjs');
  const { bridgeTokenFor } = await import('./connect/guard.mjs');   // so an email automation run here is let through serve.mjs's door
  const ms = Number(flags['worker-ms'] || 30_000);
  const pass = async () => {
    if (await torAway()) return;
    try { const r = await workerPass(space, { bridgeToken: bridgeTokenFor }); if (r.poll.length || r.events.length || r.errors.length) process.stdout.write(JSON.stringify({ pass: r }) + '\n'); }
    catch (e) { process.stderr.write('worker pass: ' + (e && e.message || e) + '\n'); }
  };
  await pass();
  setInterval(pass, ms);
}

// a webhook address of this space: anything posted to it ends up here (and in the space's Inbox table)
if (flags['inbox-address']) {
  const { newInbox, inboxClient, serverOrigin } = await import('./inbox/client.mjs');
  const { randomHex } = await import('./forms.mjs');
  await space.syncOnce().catch(() => {});
  const server = serverOrigin(flags['inbox-server'] || ''), label = String(flags['inbox-address']);
  let account = space.inboxAccounts().use.find((a) => a.server === server);
  const had = !!account;
  account ||= await newInbox({ server, operatorToken: process.env.EODB_INBOX_TOKEN || '' });
  let address = Object.keys(account.addresses).find((a) => account.addresses[a].label === label);
  if (!address) { address = randomHex(16); account.addresses[address] = { label }; }
  space.append(had ? 'inbox=' : 'inbox+', { id: account.id, json: JSON.stringify(account) });
  await space.settle();   // kept before the address starts receiving
  await inboxClient(account).on(address);
  await space.syncOnce().catch(() => {});
  process.stdout.write(JSON.stringify({ label, sendTo: inboxClient(account).sendUrl(address) }) + '\n');
}

if (flags.collect) {
  const { collectSpace } = await import('./collector.mjs');
  const ms = Number(flags['collect-ms'] || 15_000);
  let busy = false;
  const pass = async () => {
    if (busy || await torAway()) return; busy = true;
    try { const r = await collectSpace(space, { runsEvery: flags.worker ? Math.ceil(ms / 1000) : 0 }); if (r.added || r.errors.length) { process.stdout.write(JSON.stringify({ collected: r }) + '\n'); await space.syncOnce(); } }
    catch (e) { process.stderr.write('collect: ' + (e && e.message || e) + '\n'); }
    finally { busy = false; }
  };
  await pass(); setInterval(pass, ms);
}

// mail, calendar and contacts of the person who owns this device (see pim.mjs): needs `node app/pim-setup.mjs --dir <dir>` once
if (flags.pim) {
  const { pimPass } = await import('./pim.mjs');
  const ms = Number(flags['pim-ms'] || 60_000);
  const pass = async () => { if (await torAway()) return; try { const r = await pimPass(space, dir); if (r.error || r.mailError || r.davError || r.sentError || (r.mail || 0) + (r.dav ? r.dav.events + r.dav.contacts : 0) + (r.sent ? r.sent.sent + r.sent.failed : 0)) process.stdout.write(JSON.stringify({ pim: r }) + '\n'); } catch (e) { process.stderr.write('pim pass: ' + (e && e.message || e) + '\n'); } };
  await pass(); setInterval(pass, ms);
}

const stop = () => { space.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await new Promise(() => {});
