// wire-up.mjs: the administrator's part of the person's own network (wire.mjs): it makes the network card, gives WireGuard the plan the node left, lets in only the services named, and tries the places to meet.
// It opens no Foldbase, reads one file, and trusts nothing in it: every part is checked against a closed form (planProblem) and handed to programs as separate words, which no shell reads.
//
// SHUT UNLESS SAID. The filter is there before the card is, and only the services named with `on --open` are let in from it. If the filter cannot be made, there is no tunnel.
// Nothing is sent on from the card to any other network, or from another to it.
// The tunnel is taken down when the plan says off, is broken, is gone, or has not been touched by its node for STALE_MS: a node that is not running cannot say that a device was put out.
//
// Linux: iproute2, nftables, wireguard-tools, and WireGuard in the kernel. macOS: wireguard-tools and wireguard-go (Homebrew), and the system's own packet filter. Windows: not built.
// Typed gaps: another filter on the computer can still refuse what this one lets in. On macOS the programs come from Homebrew's folder, which the person's own account can change.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { MTU, KEEP_S, QUIET_MS, SLOT_MS, planProblem, confText, service, tryAt } from './wire.mjs';

export const CARD = 'hyphae0', STALE_MS = 10 * 60_000, LOOK_MS = 2000, STATUS = '/var/run/hyphae-wire.json';
const PATH = '/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/sbin:/usr/local/bin:/opt/homebrew/bin';

/** one program, its words and what it is fed -> what it printed. What it was fed is never in an error.
 * No word of ours is ever read by a shell. A program that opens /dev/stdin by name is fed through `cat`, by one fixed line: what Node hands on is a socket, and Linux opens no socket by name. Not by a file: keys are in it */
export function runProgram(cmd, args, input = '', ms = 10_000) {
  return new Promise((done, no) => {
    const byName = args.includes('/dev/stdin'), c = spawn(byName ? 'sh' : cmd, byName ? ['-c', 'cat | "$0" "$@"', cmd, ...args] : args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH, WG_ENDPOINT_RESOLUTION_RETRIES: '0' } }); let out = '', err = '';
    const t = setTimeout(() => c.kill('SIGKILL'), ms);
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.stdin.on('error', () => {});
    c.on('error', (e) => { clearTimeout(t); no(new Error(e.code === 'ENOENT' ? `${cmd} is not installed` : `${cmd}: ${e.message}`)); });
    c.on('close', (code) => { clearTimeout(t); if (code === 0) done(out); else no(new Error(`${cmd} ${args[0] || ''}: ${err.trim().split('\n')[0] || `ended with ${code}`}`)); });
    c.stdin.end(input);
  });
}
const ports = (open, proto) => [...new Set(open.map(service).filter((s) => s.proto === proto).map((s) => s.port))].sort((a, b) => a - b);

/** the whole filter for Linux, put in at once in place of the one before */
export function nftText(card, open) {
  const let_ = (proto) => { const p = ports(open, proto); return p.length ? [`    iifname "${card}" ${proto} dport { ${p.join(', ')} } accept`] : []; };
  return ['table inet hyphae_wire', 'delete table inet hyphae_wire', 'table inet hyphae_wire {',
    '  chain in {', '    type filter hook input priority -10; policy accept;', `    iifname "${card}" ct state established,related accept`, `    iifname "${card}" icmpv6 type echo-request accept`, ...let_('tcp'), ...let_('udp'), `    iifname "${card}" drop`, '  }',
    '  chain on {', '    type filter hook forward priority -10; policy accept;', `    iifname "${card}" drop`, `    oifname "${card}" drop`, '  }', '}', ''].join('\n');
}
/** the same for macOS */
export function pfText(card, open) {
  const let_ = (proto) => { const p = ports(open, proto); return p.length ? [`pass in quick on ${card} inet6 proto ${proto} from any to (${card}) port { ${p.join(' ')} } keep state`] : []; };
  return [`pass out quick on ${card} inet6 from (${card}) to any keep state`, `pass in quick on ${card} inet6 proto icmp6 from any to (${card}) icmp6-type echoreq keep state`, ...let_('tcp'), ...let_('udp'), `block drop quick on ${card} all`, ''].join('\n');
}

export function linux(run = runProgram) {
  return {
    async up(p) {
      await this.down(); await run('nft', ['-f', '-'], nftText(CARD, p.open));
      try {
        await run('ip', ['link', 'add', 'dev', CARD, 'type', 'wireguard']); await run('wg', ['syncconf', CARD, '/dev/stdin'], confText(p));
        await run('ip', ['-6', 'address', 'add', `${p.address}/128`, 'dev', CARD]); await run('ip', ['link', 'set', 'mtu', String(MTU), 'up', 'dev', CARD]); await run('ip', ['-6', 'route', 'add', p.net, 'dev', CARD]);
      } catch (e) { await this.down(); throw e; }
      return CARD;
    },
    async filter(p) { await run('nft', ['-f', '-'], nftText(CARD, p.open)); },
    alive: () => true,
    async down() { await run('ip', ['link', 'delete', 'dev', CARD]).catch(() => {}); await run('nft', ['delete', 'table', 'inet', 'hyphae_wire']).catch(() => {}); },
  };
}

export function mac(run = runProgram, { start = spawn, nameFile = '/var/run/hyphae-wire.name', wait = 5000 } = {}) {
  const ANCHOR = 'com.apple/hyphae-wire'; let go = null, card = null, token = null;   // the system's own rules already read every anchor under com.apple
  return {
    async up(p) {
      await this.down(); fs.rmSync(nameFile, { force: true });
      const mine = start('wireguard-go', ['-f', 'utun'], { stdio: 'ignore', env: { PATH, WG_TUN_NAME_FILE: nameFile, LOG_LEVEL: 'error' } }); go = mine; let gone = null;
      mine.on('error', (e) => { gone = e.code === 'ENOENT' ? 'wireguard-go is not installed' : e.message; }); mine.on('exit', () => { gone ||= 'wireguard-go ended'; if (go === mine) { go = null; card = null; } });
      try {
        for (const until = Date.now() + wait; !card;) {
          if (gone) throw new Error(gone); if (Date.now() > until) throw new Error('wireguard-go made no network card');
          let n = ''; try { n = fs.readFileSync(nameFile, 'utf8').trim(); } catch { /* not yet */ } if (/^utun\d{1,4}$/.test(n)) card = n; else await new Promise((r) => setTimeout(r, 50));   // regex-ok: a network card's name
        }
        await this.filter(p); if (!token) throw new Error('the packet filter did not start');
        await run('wg', ['syncconf', card, '/dev/stdin'], confText(p));
        await run('ifconfig', [card, 'inet6', p.address, 'prefixlen', '128', 'alias']); await run('ifconfig', [card, 'mtu', String(MTU), 'up']); await run('route', ['-q', '-n', 'add', '-inet6', '-net', p.net, '-interface', card]);
      } catch (e) { await this.down(); throw e; }
      return card;
    },
    async filter(p) { await run('pfctl', ['-q', '-a', ANCHOR, '-f', '-'], pfText(card, p.open)); if (!token) token = /Token\s*:\s*(\d+)/.exec(await run('sh', ['-c', 'pfctl -E 2>&1']))?.[1] || null; },   // it says its token on the error side
    alive: () => !!go,
    async down() {
      const g = go; go = null; card = null; if (g && g.exitCode === null) { const ended = new Promise((r) => { g.once('exit', r); setTimeout(r, 3000).unref?.(); }); g.kill('SIGTERM'); await ended; }
      await run('pfctl', ['-q', '-a', ANCHOR, '-F', 'all']).catch(() => {}); if (token) { await run('pfctl', ['-X', token]).catch(() => {}); token = null; }
    },
  };
}

/** what the node left: { plan } or { why }: there is to be no tunnel */
export function readPlan(file, now = Date.now()) {
  let fd; try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { return { why: 'the node has left no plan yet' }; }
  try {
    const s = fs.fstatSync(fd); if (!s.isFile() || s.size > 1 << 20) return { why: 'that is no plan' };
    if (s.mode & 0o077) return { why: 'the plan can be read by others on this computer: chmod 600' };
    if (now - s.mtimeMs > STALE_MS) return { why: 'the node is not running' };
    const plan = JSON.parse(fs.readFileSync(fd, 'utf8')), bad = planProblem(plan); return bad ? { why: `the plan is not right: ${bad}` } : plan.on ? { plan } : { why: 'turned off' };
  } catch { return { why: 'the plan could not be read' }; } finally { fs.closeSync(fd); }
}

/** keeps the tunnel as the plan in `file` says. -> { look(), stop(), now() } */
export function carry({ file, system, run = runProgram, log = () => {}, tell = () => {}, clock = Date.now, lookMs = LOOK_MS }) {
  let card = null, done = '', at = null, stopped = false, said = '', line = Promise.resolve().then(() => system.down()).catch(() => {});   // one before this may have ended without taking its tunnel down, and nothing here would know of it
  const peers = new Map();   // key -> { rx, heard, tried }
  const say = (t) => { if (t !== said) { said = t; log(t); } };
  const down = async (why) => { if (card) { await system.down(); card = null; } done = ''; at = null; peers.clear(); say(`no tunnel: ${why}`); tell({ up: false, why }); };
  async function pass() {
    const { plan, why } = readPlan(file, clock()); if (!plan) return down(why);
    if (card && !system.alive()) { card = null; done = ''; peers.clear(); }
    const text = JSON.stringify(plan);
    if (text !== done) {
      if (card && at.address === plan.address && at.net === plan.net) { if (at.open.join() !== plan.open.join()) await system.filter(plan); await run('wg', ['syncconf', card, '/dev/stdin'], confText(plan)); }
      else { if (card) await system.down(); card = null; peers.clear(); card = await system.up(plan); }
      done = text; at = plan;
    }
    const now = clock(), rows = new Map((await run('wg', ['show', card, 'dump'])).trim().split('\n').slice(1).map((l) => l.split('\t')).map((c) => [c[0], { by: c[2] === '(none)' ? null : c[2], shaken: Number(c[4]), rx: Number(c[5]) }]));
    const facts = [];
    for (const p of plan.peers) {
      const row = rows.get(p.key); if (!row) continue; const k = peers.get(p.key) || { rx: 0, heard: -Infinity, tried: null }; peers.set(p.key, k);
      if (row.rx > k.rx && row.shaken) k.heard = now; k.rx = row.rx; const met = now - k.heard < QUIET_MS;
      if (met) k.tried = null;
      else {
        const place = tryAt(p.turns, now), turn = place && `${place} ${Math.floor(now / SLOT_MS)}`;
        // off and on again: WireGuard then says something at once, and does not wait for its next turn to
        if (place && turn !== k.tried) { k.tried = turn; try { await run('wg', ['set', card, 'peer', p.key, 'persistent-keepalive', '0', 'endpoint', place]); await run('wg', ['set', card, 'peer', p.key, 'persistent-keepalive', String(KEEP_S)]); } catch (e) { log(`${place}: ${e.message}`); } }
      }
      facts.push({ device: p.device, address: p.address, met, ...(met ? { by: row.by } : {}) });
    }
    say('the tunnel is up'); tell({ up: true, card, address: plan.address, open: plan.open, devices: facts });
  }
  const look = () => { const p = line.then(() => (stopped ? undefined : pass())).catch(async (e) => { await system.down().catch(() => {}); card = null; done = ''; peers.clear(); say(`no tunnel: ${e.message}`); tell({ up: false, why: e.message }); }); line = p; return p; };
  const timer = setInterval(look, lookMs); look();
  return { look, async stop() { stopped = true; clearInterval(timer); await line; await down('stopped'); } };
}
/** what is so, for `status` to read without being administrator: no key and no secret is in it */
export const teller = (file = STATUS) => (facts) => { const t = `${file}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(facts) + '\n', { mode: 0o644 }); fs.renameSync(t, file); };
export function told(file = STATUS, now = Date.now()) { try { if (now - fs.statSync(file).mtimeMs > 30_000) return null; return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
export const systemHere = (platform = process.platform) => (platform === 'linux' ? linux() : platform === 'darwin' ? mac() : null);
