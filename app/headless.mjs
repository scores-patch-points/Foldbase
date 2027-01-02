// headless.mjs: run a space as a headless node — no browser, no UI, durable and encrypted at rest (passphrase), syncing over
// HTTPS routes. SSH is only for installing/starting this; the data itself moves over HTTPS (the carriers). A node founds a space
// (or joins one), then keeps syncing until stopped; its share (routes + identity) is persisted, so a restart resumes in place.
//
//   node app/headless.mjs --dir /var/lib/eodb --passphrase "$PW" --routes relay:https://relay.example      # found + share
//   node app/headless.mjs --dir /var/lib/eodb --passphrase "$PW" --join "eodb-join:1:…"                    # join an existing space
//   ... --infer [--infer-model <name>] [--infer-url <url>] [--infer-api ollama|openai]   run a model for the space's other devices (infer.mjs; see below)
//   ... --work <file.mjs>         do work for this person's other devices: the file, on this computer, exports `kinds` (work.mjs). Goes with --infer or alone
//                                  parts are taken from the queue (work-net.mjs) while this computer has room (hyphae/load.mjs); --work-at-once <n>: so many, however busy it is
//   ... --work-run                run commands for this person's other devices, each in a closed folder with no network (work-run.mjs), and take commands for them from `node app/work-put.mjs --dir <the same dir> ...`
//   ... --running               let your own other devices see what runs on this computer, and stop it (running.mjs, running-ask.mjs). Typing it says this Foldbase is yours
//   ... --worker --jobs <file.mjs>  run automations here, with this computer's own jobs (the `job` step; a `once` trigger runs on one device only)
//   ... --infer-proxy [11435]     answer as an Ollama on this computer only, with the models the space's devices serve (infer-proxy.mjs; what the Ask chat can be pointed at)
//   ... --infer-agents            with --infer-proxy: let agent tools (OpenCode, any OpenAI-style client) work through it; what they read goes to the device that runs the model
//   ... --collect [--collect-ms 15000]      empty the space's inboxes into the space (collector.mjs); add --worker to run automations on arrivals
//   ... --inbox-server https://inbox.example.org --inbox-address <label>      make a webhook address (EODB_INBOX_TOKEN opens the first inbox)
//   ... --no-update  stay on this version: without it, a node started from a download or an unchanged main keeps itself at the newest one (local/stay.mjs)
//   ... --tor        this node can also reach .onion addresses, through the Tor SOCKS port on this machine (--tor-socks, default 127.0.0.1:9050)
//   ... --way-out    the way out for your browsing from your other devices: waits at our relay for them (home-line.mjs); this node must be in your account
//   ... --apps       run apps (Apps, App stores) for your other devices, which open them as if they were there (box-host.mjs)
//   ... --remote     log in to your own computers from each other, by SSH or screen (remote.mjs, remote-end.mjs). To be logged in to, this one also needs `remote.mjs on`, run at it
//   ... --no-wireguard  stay out of the private network of your own devices, which a node in your account joins by itself once `sudo wireguard.mjs install` was run here (hyphae/WIRE.md)
//   ... --tor-only   every connection goes through Tor or does not happen; kept in <dir>/tor.json until --tor off (tor.mjs)
//   ... --radio [--reticulum-licence yes] [--rnode <port> --region eu868]   Reticulum, and LoRa through an RNode, fetched after a yes (reticulum/radio.mjs)
//   ... --read-for <lxmf address>[,...]   with --radio: read web pages for these, this person's own devices, and nothing else for them (lxmf-bot.mjs `read`)
//   ... --radio off  remove the fetched Reticulum, its settings, this node's radio address and the yes to its licence, and stop
//   With no --rnode, the radio settings named last time are kept; with none ever named, it only joins a Reticulum already running here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { torChoice, installTor, torUp } from './tor.mjs';
import { stay } from './local/stay.mjs';
import { plainly } from './cli-start.mjs';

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
// radio: nothing of Reticulum is fetched or run before a yes to its licence, and nothing else happens first
if (flags.radio !== undefined && ![true, 'on', 'off'].includes(flags.radio)) { console.error(`--radio takes nothing, on or off (not "${flags.radio}"). Nothing was started.`); process.exit(2); }
const R = flags.radio ? await import('./reticulum/radio.mjs') : null;
if (R && flags.radio === 'off') { R.removeRns(dir, { all: true }); console.error('Reticulum removed from this node, with its radio settings, its radio address and the yes to its licence.'); process.exit(0); }
if (R && !(flags['reticulum-licence'] === 'yes' || fs.existsSync(path.join(R.homeOf(dir), 'licence.json')))) {
  console.error([R.LICENCE.short, ...R.LICENCE.conditions.map((c) => `  - ${c}`), `  (${R.LICENCE.source}, read ${R.LICENCE.read})`, R.LICENCE.ours, 'To fetch it, add --reticulum-licence yes. Nothing was fetched.'].join('\n')); process.exit(2);
}
if (R && tor.mode === 'only') { console.error('--radio: Tor only: Reticulum sends over its own networks, not through Tor. Nothing was started.'); process.exit(2); }
// left running, it keeps itself at the newest version (local/stay.mjs); --no-update keeps this one. Tor only: a download could not go through Tor (tar is another program), so it does not
if (tor.mode !== 'only') await stay({ script: 'headless.mjs', root: path.join(here, '..'), dir });
else process.stderr.write('Tor only: this node does not update itself.\n');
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

// radio on: fetch (once), the radio's settings only if one was named, then this node's LXMF daemon, which the lxmf: routes and the bot use
let radio = null;
if (R) {
  try {
    if (flags.rnode || flags.region) R.writeRadioConfig(dir, { port: flags.rnode === true ? '' : String(flags.rnode || ''), region: String(flags.region || '') });
    const python = await R.getRns(dir, { yes: true, say: (t) => process.stderr.write(`radio: ${t}\n`) });
    radio = await R.startRadio({ dir, python, onLog: (t) => { if (flags.verbose) process.stderr.write(t); } });
    process.stderr.write(`radio: ${R.SIGNAL_WORDS.join(' ')}\n`);
  } catch (e) { console.error(`radio: ${e.message}`); process.exit(2); }
  flags['lxmf-bridge'] = radio.bridge;
  const say = async () => { try { const st = await radio.status(); process.stdout.write(JSON.stringify({ radio: { address: st.address, interfaces: st.interfaces, heard: st.heard ? new Date(st.heard * 1000).toISOString() : null } }) + '\n'); } catch { /* asked again next time */ } };
  await say(); setInterval(say, Number(flags['radio-status-ms'] || 300_000)).unref();
}

const syncMs = Number(flags.syncMs || 5000);
// THE COMMON CARRY (carry.mjs), only with --carriers <address,address>: this node posts and takes its share of sealed cells on the common beat, through those carriers (carrier/README.md). Not on a Tor node: not tried there.
const coverAt = tor.mode ? [] : String(flags.carriers || '').split(',').map((r) => r.trim()).filter((r) => /^https?:\/\//.test(r));
const carry = coverAt.length ? (await import('./carry.mjs')).makeCarry({ relays: coverAt }) : null;
carry?.start();
const open = () => openSpace({
  carry,
  holdEverything: true,   // an always-on node is where copies are kept
  commons: true, redundancy: true,   // the McCauley rule (commons-escape.mjs), as in the app: what only a leaving or silent place holds is copied elsewhere first
  name: flags.name || 'eodb',
  backend: fsBackend(path.join(dir, 'store')),
  blobBackend: fsBackend(path.join(dir, 'blobs')),
  cells, names, passphrase,
  join: flags.join || undefined,
  autosync: true, syncMs, reach,
  myStore: String(flags['my-store'] || process.env.EODB_MY_STORE || ''),   // --my-store https://host#token: a store of this node's own, offered to the stores it uses (commons-reciprocity.mjs)
  idlePace: flags['idle-pace'] ? true : false,   // --idle-pace: a device that finds nothing looks up to 4 times less often (app/pacing.mjs); off unless asked
  // Node-only routes: direct:tcp://host:port, reticulum:<destination hash>, lxmf:<address>?tag=<hex> (through THIS node's own LXMF daemon)
  adapters: { direct: directAdapter, reticulum: reticulumAdapter, lxmf: lxmfAdapterVia(String(flags['lxmf-bridge'] || process.env.EODB_LXMF_BRIDGE || '127.0.0.1:7772')) },
});
// a node on Tor waits for a way to the space it is joining (Tor may still be starting); without Tor, a join that finds no way stops, as before
let space = null;
while (!space) {
  try { space = await open(); }
  catch (e) {
    if (!tor.mode || e.code !== 'NO_ROUTE') { const said = plainly(e); if (said === null) throw e; console.error(`Nothing was started: ${said}`); process.exit(1); }
    process.stderr.write(`waiting: ${e.message}\n`);
    await new Promise((r) => setTimeout(r, syncMs));
  }
}

// a model this node asks, or runs for another device, is written down first: `foldbase audit --dir <dir>`
{
  const [{ recordAsks }, { journalOf }] = await Promise.all([import('./infer.mjs'), import('./connect/keeper.mjs')]);
  let journal = null; recordAsks(async (row) => (journal ||= await journalOf(space, dir)).write(row));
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
if (flags.note && !process.env.FOLDBASE_AGAIN) { space.append('ws+', { id: `w:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`, name: String(flags.note) }); await space.settle(); await space.syncOnce(); }

// its own name, told to the devices it is linked to: by itself only among the person's own (device-about.mjs mayTell), anywhere else with --device-name NAME; --device-name off says nothing. A mirror writes nothing
{
  const { mayTell } = await import('./device-about.mjs'), said = flags['device-name'], os = await import('node:os');
  const tell = async () => { try { const on = mayTell(space, said ? (said === 'off' ? 'off' : 'on') : ''); if (space.mirror || space.role === 'solo') return; if (space.setAbout(on ? { computer: typeof said === 'string' ? said : os.hostname(), kind: 'server', system: { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform } : null)) await space.settle(); } catch (e) { process.stderr.write(`device name: ${e && e.message || e}\n`); } };
  await tell(); setInterval(tell, 60_000).unref();
}

const refused = new Set();   // routes this node will not use whoever named them: each is said once
space.onStatus(() => { for (const r of space.routeList()) { const why = !refused.has(r.uri) && unreachableHere(r.uri, reach); if (why) { refused.add(r.uri); process.stdout.write(JSON.stringify({ refused: shown(r.uri), why }) + '\n'); } } });
const down = () => space.routeList().filter((r) => r.error && !r.error.startsWith('refused:')).map((r) => `${shown(r.uri)}: ${r.error}`);   // on Tor, why it is waiting
space.onStatus(() => { const s = space.report().share; if (s) process.stdout.write(JSON.stringify({ routes: s.routes, routesUp: s.routesUp, last: s.last, error: s.error, ...(tor.mode && s.error ? { why: down() } : {}), quarantined: s.quarantined, ...(s.unsynced ?{ unsynced: space.fileProblems().map((p) => `${p.name}: ${p.to === 'send' ? 'not stored on' : 'not fetched from'} ${p.where}, ${p.why}`) } : {}) }) + '\n'); });

// messages over radio: what arrives is written in the log, what this person's devices ask to send is sent (radio-chat.mjs)
if (radio) {
  const { radioChat } = await import('./radio-chat.mjs');
  const skip = [...String(flags['bot-allow'] || '').split(','), ...String(flags['read-for'] || '').split(',')].filter(Boolean);
  let line = null; const rc = radioChat(space, { send: (to, text) => line.send(to, text), skip });
  line = await radio.listen((from, text) => rc.incoming(from, text));
  setInterval(() => rc.flush().catch((e) => process.stderr.write(`radio: ${e.message}\n`)), 5000).unref();
}

// remote control from Sideband or any LXMF client: --lxmf-bot --bot-allow <lxmf address>[,<address>...]  (silent to everyone not on the list)
if (flags['lxmf-bot'] || flags['read-for']) {
  const { startLxmfBot } = await import('./lxmf-bot.mjs');
  const bot = await startLxmfBot(space, { bridge: String(flags['lxmf-bridge'] || process.env.EODB_LXMF_BRIDGE || '127.0.0.1:7772'), allow: flags['lxmf-bot'] ? String(flags['bot-allow'] || '').split(',') : [], readFor: String(flags['read-for'] || '').split(',') });
  process.stdout.write(JSON.stringify({ lxmfBot: bot.address }) + '\n');
}

// the way out for its person's browsing from their other devices (home-line.mjs), only with --way-out [wss://our.relay/pipe/]. This node must be a device of their account (its space is the
// account's), and only their other devices of that account are let through. Sites then see this computer's address.
if (flags['way-out']) {
  const AS = await import('./keys/ins-pattern/account-store.mjs'), { ownDevices, relayHop } = await import('./browse-hops.mjs'), { homeEnd } = await import('./home-line.mjs'), { siteDial } = await import('./home-exit.mjs'), { RELAYS } = await import('./relays.mjs');
  const relay = flags['way-out'] === true ? RELAYS.find((r) => r.only === 'first')?.at : String(flags['way-out']), own = () => { try { return ownDevices(AS.devices(space)); } catch { return []; } }, st = AS.stateOf(space);
  if (tor.mode) { console.error('--way-out: not with Tor.'); process.exit(2); }
  if (!relay || !relayHop(relay)) { console.error('--way-out: only one of our relays (relays.mjs).'); process.exit(2); }
  if (!st || !own().includes(space.devicePub)) { console.error('--way-out: this node is not one of your devices yet (My devices, as one).'); process.exit(2); }
  const { wireRequired, ONLY_WIRE } = await import('./hyphae/wire-end.mjs'), wait = () => homeEnd({ relay, acct: st.acct, me: space.devicePub, sign: (t) => space.signStatement(t), own, dial: siteDial() });
  if (wireRequired()) { console.error(`--way-out: ${ONLY_WIRE}`); process.exit(2); }
  let out = wait(); setInterval(() => { const no = wireRequired(); if (no && out) { out.stop(); out = null; } else if (!no && !out) out = wait(); }, 1000).unref();
  process.stdout.write(JSON.stringify({ wayOut: relay }) + '\n');
}

// log in to this person's own computers from each other (remote-end.mjs), only with --remote [wss://our.relay/pipe/]. It lets this node ask for another; this computer itself can be asked for only
// once someone at it has also run `remote.mjs on`. Both must be active devices of one account, and the computer's own login is still needed.
if (flags.remote) {
  const AS = await import('./keys/ins-pattern/account-store.mjs'), { ownDevices, relayHop } = await import('./browse-hops.mjs'), { remoteEnd, remoteAsk, settings } = await import('./remote-end.mjs'), { RELAYS } = await import('./relays.mjs');
  const relay = flags.remote === true ? RELAYS.find((r) => r.only === 'first')?.at : String(flags.remote), devices = () => { try { return AS.devices(space); } catch { return []; } }, own = () => ownDevices(devices()), st = AS.stateOf(space);
  if (tor.mode) { console.error('--remote: not with Tor.'); process.exit(2); }
  if (!relay || !relayHop(relay)) { console.error('--remote: only one of our relays (relays.mjs).'); process.exit(2); }
  if (!st || !own().includes(space.devicePub)) { console.error('--remote: this node is not one of your devices yet (My devices, as one).'); process.exit(2); }
  const cfg = { dir, relay, acct: st.acct, me: space.devicePub, sign: (t) => space.signStatement(t), own, devices, nameOf: (pub) => devices().find((d) => d.pub === pub)?.name };
  const end = remoteEnd(cfg), ask = await remoteAsk(cfg).catch((e) => { process.stderr.write(`remote: ${e.message}\n`); return null; });
  process.on('exit', () => { end.stop(); ask?.stop(); });
  process.stdout.write(JSON.stringify({ remote: relay, letsIn: settings(dir).on ? settings(dir).ways : [] }) + '\n');
}

// run apps for this person's other devices (box-host.mjs), only with --apps [wss://our.relay/pipe/]: whichever of their devices asks, the app is set up and runs here, and opens there. Needs Docker here, or a Mac.
// Only active devices of the same account are answered, and that is asked again at every message.
let RESTING = null;   // before this node ends: the apps are stopped and their files closed
if (flags.apps) {
  const AS = await import('./keys/ins-pattern/account-store.mjs'), { ownDevices, relayHop } = await import('./browse-hops.mjs'), { homeEnd } = await import('./home-line.mjs'), { makeBox } = await import('./box-run.mjs'), { boxHost } = await import('./box-host.mjs'), { RELAYS } = await import('./relays.mjs');
  const relay = flags.apps === true ? RELAYS.find((r) => r.only === 'first')?.at : String(flags.apps), { ownHome } = await import('./own-home.mjs'), st = AS.stateOf(space) || ownHome(space), own = () => { try { return AS.stateOf(space) ? ownDevices(AS.devices(space)) : ownHome(space)?.own || []; } catch { return []; } }, box = makeBox({ bin: process.env.FOLDBASE_DOCKER || null });
  if (tor.mode) { console.error('--apps: not with Tor.'); process.exit(2); }
  if (!relay || !relayHop(relay)) { console.error('--apps: only one of our relays (relays.mjs).'); process.exit(2); }
  if (!st || !own().includes(space.devicePub)) { console.error('--apps: this node is not one of your devices yet.'); process.exit(2); }
  if (!await box.can()) { console.error('--apps: Docker is not running here.'); process.exit(2); }
  const { wireRequired, ONLY_WIRE } = await import('./hyphae/wire-end.mjs'); if (wireRequired()) { console.error(`--apps: ${ONLY_WIRE}`); process.exit(2); }
  const { boxKeys } = await import('./box-key.mjs'); try { await box.unlock(await boxKeys(space)); } catch (e) { console.error(`--apps: ${e.message}`); process.exit(2); }   // the key to their files, from this person's own log
  const end = homeEnd({ relay, acct: st.acct, me: space.devicePub, sign: (t) => space.signStatement(t), own, use: 'apps', waiting: 1, dial: async (what, { data, end: over, dev }) => { const H = boxHost(box, data); return { send: (b) => (own().includes(dev) ? H.take(b) : over()), close: () => H.close() }; } });
  process.on('exit', () => { end.stop(); box.close(); }); RESTING = () => { end.stop(); return box.rest(); };
  process.stdout.write(JSON.stringify({ apps: relay }) + '\n');
}

// a private network of this person's own devices (hyphae/wire-end.mjs, WIRE.md): by itself on a node in their account, once `sudo wireguard.mjs install` was run at this computer; --no-wireguard for none.
// This part runs as the person. Not with Tor: WireGuard would show this computer's address.
let wire = null;
if (!flags['no-wireguard'] && !tor.mode) {
  const AS = await import('./keys/ins-pattern/account-store.mjs'), { ownDevices } = await import('./browse-hops.mjs'), { wireEnd } = await import('./hyphae/wire-end.mjs');
  wire = wireEnd({ dir, space, acct: () => { try { return AS.accountOf(space); } catch { return null; } }, own: () => { try { return ownDevices(AS.devices(space)); } catch { return []; } }, log: (t) => process.stderr.write(t + '\n') });
}

// Tor only, with Tor down: the passes below wait for it. A mail, a link or an automation tried now would be recorded as failed, and not tried again.
const torAway = async () => reach.torOnly && !(await torUp());

// stigmergic worker: no one schedules anything. On each pass the node syncs with its peers, claims any due poll/schedule
// trigger or unhandled webhook event, runs the automation, and publishes the run (and every node result) back as entries.
// Any number of devices can do this; the claims in the shared log are the coordination.
if (flags.worker) {
  const { workerPass } = await import('./worker.mjs');
  // --jobs <file.mjs>: the file exports `jobs = { name: async () => ({ ok, text }) }`, what this computer can do for a `job` step
  const jobs = flags.jobs ? (await import(new URL(String(flags.jobs), `file://${process.cwd()}/`).href)).jobs : undefined;
  const { bridgeTokenFor } = await import('./connect/guard.mjs');   // so an email automation run here is let through serve.mjs's door
  const ms = Number(flags['worker-ms'] || 30_000);
  const pass = async () => {
    if (await torAway()) return;
    try { const r = await workerPass(space, { bridgeToken: bridgeTokenFor, jobs }); if (r.poll.length || r.events.length || r.errors.length) process.stdout.write(JSON.stringify({ pass: r }) + '\n'); }
    catch (e) { process.stderr.write('worker pass: ' + (e && e.message || e) + '\n'); }
  };
  await pass();
  setInterval(pass, ms);
}

// run a model for the other devices of the space (infer.mjs): they ask by writing an entry, this node runs the model on ITS computer and writes the
// answer back. The address of the model runtime is only ever what is given here; a request cannot name one. Its key, if it needs one, is read from the
// environment, never from an argument (a process list shows arguments) and never from the log.
//   --infer                       serve; with the defaults: Ollama at http://127.0.0.1:11434
//   --infer-model <name>          the model a request that names none gets (else the first the runtime lists)
//   --infer-url <url>             where the runtime is (or $EODB_INFER_URL)
//   --infer-api ollama|openai     which API the runtime speaks (openai: llama.cpp's server, LM Studio, vLLM...; default url http://127.0.0.1:8080/v1)
//   --infer-ms <n>                how often to look for requests (default 2000)
const queued = [];   // the kinds of work this computer does for the queue between the person's own devices
if (flags.infer || flags.work || flags.running) {
  const { serve, ollama, openaiCompatible, T } = await import('./infer.mjs');
  const api = String(flags['infer-api'] || 'ollama');
  if (api !== 'ollama' && api !== 'openai') { console.error(`--infer-api is ollama or openai, not "${api}"`); process.exit(2); }
  const url = flags['infer-url'] || process.env.EODB_INFER_URL || undefined, model = flags['infer-model'] || process.env.EODB_INFER_MODEL || '';
  const runtime = !flags.infer ? null : api === 'openai' ? openaiCompatible({ url, model, key: process.env.EODB_INFER_KEY || '' }) : ollama({ url, model });
  let generate = runtime;
  if (flags.work) {
    if (flags.work === true) { console.error('--work takes a file that exports `kinds` (work.mjs)'); process.exit(2); }
    const { kinds } = await import(pathToFileURL(path.resolve(String(flags.work))).href), { doer, nameOf } = await import('./work.mjs');
    if (!Array.isArray(kinds) || !kinds.length) { console.error(`${flags.work} exports no kinds of work`); process.exit(2); }
    generate = doer(kinds, runtime); process.stdout.write(JSON.stringify({ work: kinds.map(nameOf) }) + '\n');
    queued.push(...kinds);
  }
  let from = null;
  if (flags.running) {
    const { makeRunning } = await import('./running.mjs'), { runningKind, isRunning, mayAsk } = await import('./running-ask.mjs'), { doer } = await import('./work.mjs');
    generate = doer([...(generate && generate !== runtime ? (await import(pathToFileURL(path.resolve(String(flags.work))).href)).kinds : []), runningKind(space, makeRunning({ dir: path.join(dir, 'running'), judged: true }))], runtime);
    from = (q) => !isRunning(q.model) || mayAsk(space, q.entry); process.stdout.write(JSON.stringify({ running: true }) + '\n');
  }
  if (runtime) process.stdout.write(JSON.stringify({ infer: { api, url: runtime.url, model: model || null } }) + '\n');
  let lastErrors = '';   // a runtime that is down fails every pass: say it when it starts and when it changes, not every two seconds
  serve(space, {
    generate, from, passMs: Number(flags['infer-ms'] || T.passMs),
    onPass: (r) => {
      const errors = r.errors.map((e) => e.error), said = JSON.stringify(errors), quiet = said === lastErrors && !r.advertised && !r.served.length; lastErrors = said;
      if (!quiet && (r.advertised || r.served.length || errors.length)) process.stdout.write(JSON.stringify({ infer: { advertised: r.advertised, served: r.served, errors } }) + '\n');
    },
    onError: (e) => process.stderr.write('infer pass: ' + (e && e.message || e) + '\n'),
  });
}

// the queue between the person's own devices (work-net.mjs): this computer takes a part when hyphae's load manager says there is room (hyphae/load.mjs), and what it does then holds a place in the same line as all heavy work here. Commands (work-run.mjs) are asked for there only, never by an entry in the log:
// a member of the space who is not this person cannot ask for one
if (flags['work-run']) {
  const { runKinds, holds } = await import('./work-run.mjs'), no = await holds();
  if (no) process.stderr.write(`--work-run: commands are not run here: ${no}. They can still be sent from here.\n`); else queued.push(...runKinds);
}
if (queued.length || flags['work-run']) {
  const { joinWork } = await import('./work-net.mjs'), { makeLoad } = await import('./hyphae/load.mjs'), load = makeLoad(), { keepWork } = await import('./work-keep.mjs');
  const onError = (e) => process.stderr.write(`work: ${(e && e.message) || e}\n`), note = (n) => process.stdout.write(JSON.stringify({ job: n }) + '\n');
  // how long each sort of work took each device, so that the next goes where it is done first (hyphae/queue.mjs): numbers and marks only, the last 2000 (typed gap), in this node's own folder
  const book = path.join(dir, 'work-times.json'); let held = []; try { held = JSON.parse(fs.readFileSync(book, 'utf8')); } catch { /* none yet */ }
  const past = new Map(Array.isArray(held) ? held : []), set = past.set.bind(past); let later = null;
  past.set = (k, v) => { past.delete(k); set(k, v); later ||= setTimeout(() => { later = null; try { fs.writeFileSync(`${book}.new`, JSON.stringify([...past].slice(-2000)), { mode: 0o600 }); fs.renameSync(`${book}.new`, book); } catch (e) { onError(e); } }, 2000); return past; };
  const work = await joinWork(space, { past, disk: keepWork(path.join(dir, 'jobs'), space.jobKey(), { onError }), kinds: queued.map((k) => load.placed(k)), room: (wanting) => (flags['work-at-once'] ? Number(flags['work-at-once']) || 0 : load.spare(wanting)), onError, note, show: (list) => load.jobs(list) });
  if (flags['work-run']) { const { listenPut } = await import('./work-put.mjs'); await listenPut(work, dir).then((at) => process.stdout.write(JSON.stringify({ workRun: { here: queued.some((k) => k.name === 'run'), at } }) + '\n'), onError); }
}

// answer as an Ollama on THIS computer (127.0.0.1 only) with the models the space's devices serve, so a program that talks to Ollama, the Ask chat among them
// (FOLD_MOUTH_URL), uses another device's model with nothing changed but an address (infer-proxy.mjs). What is asked through it becomes entries of the space,
// sealed to the device that runs the model: that device reads them, and the log keeps them. It has no key, so it is never offered beyond this computer.
//   --infer-proxy [port]          default port 11435
//   --infer-agents                agent tools may work through it: the files and command output they read are written into the space too, sealed (infer.mjs)
if (flags['infer-agents'] && !flags['infer-proxy']) { console.error('--infer-agents goes with --infer-proxy'); process.exit(2); }
if (flags['infer-proxy']) {
  const { listenProxy } = await import('./infer-proxy.mjs');
  const port = flags['infer-proxy'] === true ? 11435 : Number(flags['infer-proxy']);
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('--infer-proxy takes a port number (default 11435)'); process.exit(2); }
  const agents = !!flags['infer-agents'];
  const proxy = await listenProxy(space, { port, agents, onAsk: (a) => process.stdout.write(JSON.stringify({ inferProxy: a }) + '\n') });
  process.stdout.write(JSON.stringify({ inferProxy: { url: proxy.url, agents, note: 'what is asked through this address is written into the space, sealed to the one device that runs the model' + (agents ? ', including the files and command output an agent reads: that device reads them' : ': that device reads it') } }) + '\n');
}

// a webhook address of this space: anything posted to it ends up here (and in the space's Inbox table)
if (flags['inbox-address']) {
  const { newInbox, inboxClient, serverOrigin, publisherFor } = await import('./inbox/client.mjs');
  const { randomHex } = await import('./forms.mjs');
  await space.syncOnce().catch(() => {});
  const server = serverOrigin(flags['inbox-server'] || ''), label = String(flags['inbox-address']);
  // opening an address takes the owner's key for the inbox, so this uses an inbox the node holds that key for, or opens one
  const held = await publisherFor(space, { accounts: space.inboxAccounts().use.filter((a) => a.server === server) }), had = !!held;
  const account = held ? held.account : await newInbox({ server, operatorToken: process.env.EODB_INBOX_TOKEN || '', seal: (text) => space.sealForOwners(text) });
  const ownerKey = held ? held.ownerKey : account.ownerKey;
  let address = Object.keys(account.addresses).find((a) => account.addresses[a].label === label);
  if (!address) { address = randomHex(16); account.addresses[address] = { label }; }
  await space.appendSealed(had ? 'inbox=' : 'inbox+', { id: account.id, json: JSON.stringify(account) });
  await space.settle();   // kept before the address starts receiving
  await inboxClient(account, undefined, { ownerKey }).on(address);
  await space.syncOnce().catch(() => {});
  process.stdout.write(JSON.stringify({ label, sendTo: inboxClient(account).sendUrl(address) }) + '\n');
}

if (flags.collect) {
  const { collectSpace } = await import('./collector.mjs');
  const ms = Number(flags['collect-ms'] || 15_000);
  let busy = false;
  const pass = async () => {
    if (busy || await torAway()) return; busy = true;
    try { const r = await collectSpace(space); if (r.added || r.errors.length) { process.stdout.write(JSON.stringify({ collected: r }) + '\n'); await space.syncOnce(); } }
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

// ending puts away what it holds first: written to the disk, and one last pass to the other devices, though not for long
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; const soon = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, ms))]); if (RESTING) await soon(RESTING(), 20_000); if (wire) await soon(wire.stop(), 5000); await soon(space.settle(), 30_000); await soon(space.syncOnce(), 10_000); space.close(); if (radio) await radio.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await new Promise(() => {});
