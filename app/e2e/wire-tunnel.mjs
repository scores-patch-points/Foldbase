// The person's own network with real WireGuard, a real filter and real routers (hyphae/WIRE.md). By hand, on Linux as administrator, in a container of its own:
//   docker run --rm --privileged -v "$PWD":/src:ro IMAGE node /src/app/e2e/wire-tunnel.mjs      IMAGE: node 24 with wireguard-tools, nftables, iproute2, iputils-ping
// Four computers, each a network namespace: `desk` and `lap`, each behind a router that gives every connection another port (the hardest kind), and two hubs in the open. Each runs a real Foldbase and wire-root.mjs.
// What would show it wrong: no tunnel; a port open that nobody named; no way on when a hub dies; a device put out that still gets in; a tunnel that outlives its node; a pair with no preshared key.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url), app = path.join(path.dirname(self), '..'), W = '/tmp/wire', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const put = (f, t) => { fs.writeFileSync(`${W}/${f}.new`, t); fs.renameSync(`${W}/${f}.new`, `${W}/${f}`); }, get = (f) => { try { return fs.readFileSync(`${W}/${f}`, 'utf8'); } catch { return null; } };
const until = async (what, f, ms) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return { v, s: Math.round((Date.now() - t) / 1000) }; if (Date.now() - t > ms) throw new Error(`not in ${ms / 1000} s: ${what}`); await wait(500); } };

/** one computer: a Foldbase in the account, its end of the network, and two services */
async function device(name) {
  const { openSpace } = await import('../engine.mjs'), B = await import('../vendor/pharos/browser-store.mjs'), AS = await import('../keys/ins-pattern/account-store.mjs'), { ownDevices } = await import('../browse-hops.mjs'), { wireEnd } = await import('../hyphae/wire-end.mjs');
  const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor/pharos/cells.json'), 'utf8')), first = name === 'desk', dir = `${W}/${name}`, routes = ['relay:http://192.0.2.9:8852'];
  for (const p of [8080, 9090]) http.createServer((q, r) => r.end(`${name} ${p}`)).listen(p, '::');
  const join = first ? undefined : (await until('a link', () => get('link'), 60_000)).v;
  const space = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...(join ? { join } : {}) });
  if (first) { put('link', await space.share({ routes, edit: true })); AS.createAccount(space); }
  const wire = wireEnd({ dir, space, acct: () => AS.accountOf(space), own: () => { try { return ownDevices(AS.devices(space)); } catch { return []; } }, log: (t) => console.log(`${name}: ${t}`) });
  process.on('SIGTERM', async () => { await wire.stop(); process.exit(0); });
  for (;;) {
    try {
      await space.settle(); await space.syncOnce();
      if (!first) { if (!get(`${name}.id`) && space.members().some((m) => m.self)) put(`${name}.id`, `${space.devicePub} ${await space.myCode()}`); AS.offerJoin(space); }
      else {
        for (const o of ['lap', 'hub1', 'hub2']) { const id = get(`${o}.id`); if (!id) continue; const [pub, ...code] = id.split(' '), m = space.members().find((x) => x.pub === pub); if (m && !m.mine && await space.verifyMember(pub, code.join(' '))) space.markMine(pub); }
        AS.sponsorJoins(space); if (get('revoke')) { AS.revokeDevice(space, get('revoke')); fs.rmSync(`${W}/revoke`); }
      }
    } catch (e) { console.log(`${name}: ${e.message}`); }
    await wait(1000);
  }
}

async function world() {
  const sh = (c, ok = false) => { const r = spawnSync('sh', ['-c', c], { encoding: 'utf8' }); if (r.status && !ok) throw new Error(`${c}\n${r.stderr}`); return { ok: r.status === 0, out: r.stdout.trim() }; }, on = (ns, c, ok = true) => sh(`ip netns exec ${ns} ${c}`, ok);
  const kids = [], start = (ns, script) => { const k = spawn('ip', ['netns', 'exec', ns, 'sh', '-c', script], { stdio: 'inherit' }); kids.push(k); return k; }, end = (k) => new Promise((r) => { k.once('exit', r); k.kill('SIGTERM'); });
  process.on('exit', () => { for (const k of kids) k.kill('SIGKILL'); });
  fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
  sh('ip netns add net && ip -n net link add br0 type bridge && ip -n net link set br0 up && ip -n net link set lo up && ip -n net addr add 192.0.2.9/24 dev br0');
  const open = (ns, ip) => sh(`ip netns add ${ns}; ip -n ${ns} link set lo up; ip link add w-${ns} netns net type veth peer name eth0 netns ${ns}; ip -n net link set w-${ns} master br0 up; ip -n ${ns} addr add ${ip}/24 dev eth0; ip -n ${ns} link set eth0 up`);
  open('hub1', '192.0.2.1'); open('hub2', '192.0.2.2'); open('r1', '192.0.2.11'); open('r2', '192.0.2.12');
  for (const [d, r, net] of [['desk', 'r1', '192.168.1'], ['lap', 'r2', '10.0.0']]) {
    sh(`ip netns add ${d}; ip -n ${d} link set lo up; ip link add in0 netns ${r} type veth peer name eth0 netns ${d}; ip -n ${r} addr add ${net}.1/24 dev in0; ip -n ${r} link set in0 up; ip -n ${d} addr add ${net}.10/24 dev eth0; ip -n ${d} link set eth0 up; ip -n ${d} route add default via ${net}.1; ip netns exec ${r} sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'`);
    sh(`printf 'table ip nat { chain p { type nat hook postrouting priority 100; oifname "eth0" masquerade fully-random; }; }\ntable ip f { chain f { type filter hook forward priority 0; policy accept; iifname "eth0" ct state new drop; }; }\n' | ip netns exec ${r} nft -f -`);
  }
  const relay = start('net', `exec node -e "import('${app}/relay.mjs').then((m) => m.startRelay({ port: 8852, host: '0.0.0.0' }))"`); void relay;
  const names = ['desk', 'lap', 'hub1', 'hub2'], ends = {}, ups = {}, results = [], done = (t) => { results.push(t); console.log(`OK  ${t}`); };
  for (const n of names) {
    fs.mkdirSync(`${W}/${n}`, { mode: 0o700 }); fs.mkdirSync(`${W}/${n}-run`);
    if (n.startsWith('hub')) on(n, `node ${app}/wireguard.mjs on --hub 192.0.2.${n.at(-1)} --dir ${W}/${n}`, false);
    ups[n] = start(n, `mount --make-rprivate / 2>/dev/null; mount --bind ${W}/${n}-run /var/run && exec node ${app}/hyphae/wire-root.mjs ${W}/${n}/wireguard-plan.json`);
    ends[n] = start(n, `mount --make-rprivate / 2>/dev/null; mount --bind ${W}/${n}-run /var/run && exec node ${self} device ${n}`);
  }
  const facts = (n) => { try { return JSON.parse(get(`${n}-run/hyphae-wire.json`)); } catch { return null; } }, met = (n, o) => facts(n)?.devices?.find((d) => d.address === facts(o)?.address && d.met);
  const web = (from, to, port) => { const a = facts(to)?.address || web.last[to]; web.last[to] = a; return on(from, `node -e "fetch('http://[${a}]:${port}/',{signal:AbortSignal.timeout(4000)}).then(r=>r.text()).then(t=>console.log(t),()=>process.exit(1))"`); }; web.last = {};
  const ping = (from, addr) => on(from, `ping -6 -c 1 -W 2 ${addr}`).ok;
  try {
    let t = await until('desk and lap meet', () => met('desk', 'lap') && met('lap', 'desk'), 240_000); const D = facts('desk'), L = facts('lap'); web.last = { desk: D.address, lap: L.address };
    const by = met('desk', 'lap').by; if (!/^192\.0\.2\.[12]:5182[1-9]$/.test(by)) throw new Error(`met by ${by}`); done(`desk and lap, each behind a router, meet through a hub (${by}), ${t.s} s from nothing, accounts and all`);
    if (!ping('desk', L.address) || !ping('lap', D.address)) throw new Error('no ping'); done('packets go both ways');
    const psk = on('desk', 'wg show hyphae0 preshared-keys').out.split('\n'); if (psk.length !== 3 || psk.some((l) => l.includes('(none)'))) throw new Error('a pair with no preshared key'); done('every pair has its preshared key');
    if (web('desk', 'lap', 8080).ok || web('desk', 'lap', 9090).ok) throw new Error('open without being named'); done('nothing is open that was not named');
    on('lap', `node ${app}/wireguard.mjs on --open 8080 --dir ${W}/lap`, false); t = await until('8080 opens', () => web('desk', 'lap', 8080).out === 'lap 8080', 30_000); if (web('desk', 'lap', 9090).ok) throw new Error('9090 opened too'); if (web('hub1', 'lap', 9090).ok) throw new Error('a hub reached 9090'); done(`8080 named: reached after ${t.s} s, and 9090 still is not`);
    const bad = by.split(':')[0].at(-1), good = bad === '1' ? '2' : '1'; sh(`ip -n net link set w-hub${bad} down`); t = await until('the other hub', () => met('desk', 'lap')?.by.startsWith(`192.0.2.${good}:`) && web('desk', 'lap', 8080).ok, 300_000); done(`hub${bad} lost: on through hub${good} after ${t.s} s`);
    sh(`ip -n net link set w-hub${bad} up`);
    await end(ends.hub1); await until('the tunnel closes with its node', () => !on('hub1', 'ip link show hyphae0').ok, 20_000); done('a node that ends takes its tunnel with it');
    put('revoke', get('lap.id').split(' ')[0]); t = await until('lap is put out', () => !on('desk', 'wg show hyphae0 peers').out.includes(on('lap', 'wg show hyphae0 public-key').out || 'gone') && !ping('desk', L.address), 60_000); await until('its own tunnel closes', () => !on('lap', 'ip link show hyphae0').ok, 60_000); done(`lap put out of the account: shut out after ${t.s} s, and its own tunnel is closed`);
    await end(ups.desk); if (on('desk', 'ip link show hyphae0').ok || on('desk', 'nft list table inet hyphae_wire').ok) throw new Error('left behind'); done('stopped: no card and no filter left behind');
    console.log(`ALL ${results.length} HELD`); process.exit(0);
  } catch (e) { console.log(`FAILED after ${results.length}: ${e.message}`); for (const n of names) { console.log(n, JSON.stringify(facts(n))); console.log(on(n, 'wg show hyphae0').out.replace(/(private|preshared) key: .*/g, '$1 key: (hidden)')); } process.exit(1); }
}
if (process.argv[2] === 'device') await device(process.argv[3]); else await world();
