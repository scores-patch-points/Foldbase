'use strict';
// This computer and the person's other computers, for browsing (app/own-way.mjs, app/ipfs-line.mjs, app/home-line.mjs): here it waits over IPFS for their other devices, and gives this app's own browser a way through another one.
// The page says who is who from the person's account (index.html homeTick) and signs; the device key never comes here. Only their own active devices are let in or gone to.
/** load: an app module. ipfs(): the app's IPFS program, running. -> { set, proxy, login, ready, end } */
exports.createOwnWay = function createOwnWay({ load, ipfs, log = () => {} }) {
  let now = null, serving = null, away = null, line = null, relay = '', prox = null, turn = Promise.resolve();
  const own = () => (now ? now.own : []), sign = (t) => now.sign(t);
  const servingEnd = async () => { const s = serving; serving = null; if (s) { s.end.stop(); await s.H.stop(); } };
  const awayEnd = async () => { const a = away; away = null; if (a) await a.stop(); };
  /** have the two computers met only through a stranger's relay? Those carry a greeting and not a page, so it is said at once, and they are asked to find a straight way for next time */
  const roundabout = async (call, peer) => {
    const all = (JSON.parse((await call('swarm/peers', [], { ms: 3000 })).toString()).Peers || []).filter((x) => x.Peer === peer), only = all.length > 0 && all.every((x) => x.Addr.includes('/p2p-circuit'));
    if (only) call('swarm/connect', [['arg', `/p2p/${peer}`]]).catch(() => {}); return only;
  };
  const speaker = async () => { const n = await ipfs(); return (await load('ipfs-carrier.mjs')).speak(n.api, n.word); };
  async function apply(cfg) {
    (await load('vendor/pharos/identity-pure.mjs')).usePure();   // this process checks signatures itself: with nothing to check them by, everyone is refused
    now = cfg; const who = `${cfg.acct} ${cfg.me}`, to = cfg.via && cfg.via !== cfg.me && cfg.own.includes(cfg.via) ? cfg.via : '';
    if (serving && (!cfg.serve || serving.who !== who)) await servingEnd();
    if (cfg.serve && cfg.own.includes(cfg.me) && !serving) {
      const [call, { ipfsHome }, { homeEnd, homeTag }, { siteDial }] = await Promise.all([speaker(), load('ipfs-line.mjs'), load('home-line.mjs'), load('home-exit.mjs')]);
      const H = await ipfsHome(call, { tag: await homeTag(cfg.acct, cfg.me) }), peer = JSON.parse((await call('id')).toString()).ID;
      serving = { who, H, peer, end: homeEnd({ relay: '', acct: cfg.acct, me: cfg.me, sign, own, WS: H.WS, dial: siteDial() }) };
    }
    if (away && (!to || away.peer !== cfg.peer)) await awayEnd();
    const { homeThrough, homeTag } = await load('home-line.mjs'), { eitherLine } = await load('own-way.mjs');
    relay ||= (await load('relays.mjs')).RELAYS.find((r) => r.only === 'first')?.at || '';
    if (line && line.id !== `${who} ${to}`) line = null;
    if (to && !line) line = { id: `${who} ${to}`, Hop: homeThrough({ relay, acct: cfg.acct, home: to, me: cfg.me, sign, own, ms: 30_000, WS: eitherLine(globalThis.WebSocket, () => (away && away.WS) || null, { took: (by) => { if (line && line.by !== by) { line.by = by; log(`through the other computer by ${by}`); } } }) }) };
    if (to && cfg.peer && !away) {
      const { ipfsAway } = await load('ipfs-line.mjs'), call = await speaker(), at = [['arg', `/p2p/${cfg.peer}`]]; away = Object.assign(await ipfsAway(call, cfg.peer, { tag: await homeTag(cfg.acct, to), no: () => roundabout(call, cfg.peer) }), { peer: cfg.peer });
      // finding the other computer can take a while: it is found now and held on to, not when a page is waiting for it
      call('swarm/peering/add', at).catch((e) => log(e.message)); call('swarm/connect', at).catch((e) => log(e.message));
    }
    return { peer: serving ? serving.peer : '', way: !!line };
  }
  return {
    /** cfg: { acct, me, own: [keys], serve, via, peer, sign(text) -> hex }. -> { peer (this computer's, while it waits), way } or { error } */
    set(cfg) { const p = turn.then(() => apply(cfg)).catch((e) => { log(e.message); return { error: e.message }; }); turn = p; return p; },
    get ready() { return !!line; },
    /** new tabs go that way without being asked: only where the person chose it */
    get always() { return !!(line && now && now.always); },
    needsIpfs: () => !!(serving || away),
    /** the proxy settings a jar of tabs is given. No "direct" in it: what cannot go this way goes nowhere */
    async proxy() {
      if (!prox) prox = load('own-way.mjs').then((m) => m.ownProxy(function through(url) { if (!line) throw new Error('no line'); return new line.Hop(url); })).catch((e) => { prox = null; throw e; });
      return { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${(await prox).port}`, proxyBypassRules: '<-loopback>' };
    },
    /** the word for that proxy, when Chromium asks for it; null for any other */
    async login(info) { if (!prox || !info || !info.isProxy || info.host !== '127.0.0.1') return null; const p = await prox; return Number(info.port) === p.port ? [p.user, p.word] : null; },
    end() { servingEnd().catch(() => {}); awayEnd().catch(() => {}); line = null; if (prox) prox.then((p) => p.stop(), () => {}); prox = null; },
  };
};
