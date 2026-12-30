#!/usr/bin/env node
// wireguard.mjs: a private network of your own devices, carried by WireGuard (hyphae/WIRE.md). A node (`node app/headless.mjs --dir …`) that is one of your devices joins by itself, once `install` was run there.
import os from 'node:os';
import path from 'node:path';
import { isMain, failed } from './cli-start.mjs';
import { settings, turnOn, turnOff, planFile, requireWire, wireRequired } from './hyphae/wire-end.mjs';
import { told } from './hyphae/wire-up.mjs';
import { install, uninstall, upNow } from './hyphae/wire-root.mjs';
import { LISTEN, FIRST_PORT, MOST_PAIRS } from './hyphae/wire.mjs';

const HELP = `wireguard: a private network of your own devices.

  sudo wireguard install    once on each computer: the tunnel is then there by itself, also after a restart
  sudo wireguard uninstall  take it away
  sudo wireguard up         the same as install, only while this runs
  wireguard on [--open 22,53/udp] [--hub ADDRESS] [--listen PORT]
                         what your devices can reach here. Nothing, until you name it with --open.
                         --hub: this computer has a public address, so your others can meet at it
  wireguard off          stay out of it
  wireguard status       what is up, and each device's address
  wireguard require on   your devices reach this computer, and it them, over WireGuard or not at all:
                         remote login by relay and the way out for browsing are refused
  wireguard require off  as it was (the default)

  --dir FOLDER           the node's folder (or EODB_DIR)`;

export async function run(argv, out = (s) => process.stdout.write(`${s}\n`)) {
  const words = [...argv], take = (n) => { const i = words.indexOf(n); if (i < 0) return undefined; const v = words[i + 1]; if (v === undefined || v.startsWith('--')) throw new Error(`${n} needs a value`); words.splice(i, 2); return v; };
  const d = take('--dir'), dir = d || process.env.EODB_DIR || path.join(os.homedir(), '.foldbase', 'remote'), open = take('--open'), hub = take('--hub'), listen = take('--listen'), [what = 'help', a] = words;
  if (what !== 'help' && words.some((w) => w.startsWith('--'))) throw new Error(`there is no ${words.find((w) => w.startsWith('--'))}`);
  if (what === 'on') {
    turnOn(dir, { open: open ? open.split(',').map((s) => s.trim()) : [], hub: hub ?? null, listen: listen === undefined ? LISTEN : Number(listen) }); const s = settings(dir);
    out(`On. ${s.open.length ? `Your devices can reach: ${s.open.join(', ')}.` : 'Your devices can reach nothing here yet: name it with --open.'}${told()?.for === planFile(dir) ? '' : ` Once, if you have not: sudo node app/wireguard.mjs install --dir '${path.resolve(dir)}'`}`);
    if (s.hub) out(`Let these in at its firewall, UDP: ${s.listen}, and ${FIRST_PORT} to ${FIRST_PORT + MOST_PAIRS - 1}.`);
  } else if (what === 'off') { turnOff(dir); out(`Off.${wireRequired() ? ' WireGuard is still required here, so your devices cannot log in at all: wireguard require off' : ''}`); }
  else if (what === 'require') {
    if (a === 'on' || a === 'off') requireWire(a === 'on'); else if (a) throw new Error('require on, or require off');
    out(wireRequired() ? `Required: over WireGuard or not at all.${settings(dir).on ? '' : ' It is off here: wireguard on'}` : 'Not required.');
  } else if (what === 'status') {
    const s = settings(dir), here = told(), t = here?.for === planFile(dir) ? here : null; out(`${s.on ? `On.${s.hub ? ` Others can meet at ${s.hub}.` : ''} Let in: ${s.open.join(', ') || 'nothing'}.` : 'Off.'}${wireRequired() ? ' Required.' : ''}`);
    if (!t) out(here ? 'No tunnel: the one here is for another node\u2019s folder. Name that with --dir.' : `No tunnel here yet. Once: sudo node app/wireguard.mjs install --dir '${path.resolve(dir)}'`); else if (!t.up) out(`No tunnel: ${t.why}.`);
    else { out(`This one: ${t.address}`); for (const d of t.devices) out(`${d.device.slice(0, 8)}  ${d.address}  ${d.met ? `connected, by ${d.by}` : 'not connected'}`); }
  } else if (what === 'up') await upNow(planFile(dir));
  else if (what === 'install' || what === 'uninstall') {
    if (process.getuid?.() !== 0) throw new Error('this one needs an administrator: put sudo before it'); if (what === 'uninstall') { await uninstall(); return out('Taken away.'); }
    if (d === undefined) throw new Error('name the node\u2019s folder with --dir: under sudo it cannot be guessed');
    await install({ plan: planFile(dir) }); out('Installed. This computer joins your other devices by itself. Nothing on it can be reached until you name it: wireguard on --open 22');
  } else out(HELP);
}
if (isMain(import.meta.url)) run(process.argv.slice(2)).catch(failed('wireguard'));
