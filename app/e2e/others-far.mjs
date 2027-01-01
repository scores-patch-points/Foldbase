// others-far.mjs: others.mjs between two computers on different networks, over the real public relays and address server, with made-up notes. It says on those relays that these browsers hold for others (the notes lapse in 2 hours).
//   on the one:    node app/e2e/others-far.mjs hold 3 900      browsers that hold, and for how long
//   on the other:  node app/e2e/others-far.mjs keep            a person, and then a new device of theirs with nothing but the way in
import assert from 'node:assert/strict';
process.env.LIVE = '1';
const { start, waitFor, sleep } = await import('./devices.mjs');
const [mode, count = '3', secs = '900'] = process.argv.slice(2), W = await start({ args: process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : [] }), t0 = Date.now(); let failed = false;
const say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${s}`), config = `window.EODB_ROUTES=${JSON.stringify(['relay:' + W.relayUrl])};window.EODB_KEY_RELAY=${JSON.stringify(W.relayUrl)};`;
const make = async (name, url) => { const d = await W.device(url, { name, config }); await W.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, d.tab); return d; };
try {
  if (mode === 'hold') {
    const all = []; for (let i = 0; i < Number(count); i++) { const h = await make('holder ' + (i + 1)); await W.begin(h); await waitFor('holding is there', () => h.ev('!!window.EODB_OTHERS')); await h.ev('EODB_OTHERS.tell(true).then(() => 1)'); await waitFor('it holds', () => h.ev('EODB_OTHERS.state().holding')); all.push(h); }
    say(`${all.length} hold`); let was = '';
    while (Date.now() - t0 < Number(secs) * 1000) { await sleep(3000); const now = (await Promise.all(all.map((h) => h.ev('Math.round(EODB_OTHERS.state().held / 1024)')))).join(', '); if (now !== was) say(`held, in KB: ${was = now}`); }
  } else {
    const P = await make('the person'); await W.begin(P); await P.note('Letters'); await P.note('Accounts');
    say('found: ' + await P.ev(`import('./others-meet.mjs').then(async (m) => { const M = m.makeMeet({ relays: () => EODB_RELAYS_TRIED = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom'], ice: () => EODB_ICE([]) }), l = await M.find(), out = []; for (const x of l.slice(0, 6)) { const t = Date.now(); out.push(await M.call(x.id).then((c) => { c.close(); return 'reached in ' + (Date.now() - t) + ' ms'; }, (e) => e.message)); } M.close(); return JSON.stringify(out); })`));
    await P.ev('othersKeep(true).then(() => 1)'); assert.deepEqual(await P.ev('window.__said'), []);
    const st = () => P.ev('EODB_OTHERS.placeOf(ENGINE.name)?.state()'), placed = () => waitFor('every piece kept somewhere', async () => { const s = await st(); if (s && s.pieces > 0 && s.once === s.pieces) return s; P.ev('ENGINE.syncOnce().then(() => 1)').catch(() => {}); return null; }, 240000).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await st())); });
    let s = await placed(); say(`${s.pieces} pieces, seen to be kept by ${s.holders} browser(s) on another network`);
    const link = await P.ev('ENGINE.share({ until: null }).then(String)'); await sleep(3000); s = await placed(); say(`${s.pieces} placed after the link was made`);
    if (W.relay.close) await W.relay.close(); else W.relay.server.close(); await P.ev('EODB_OTHERS.close(), 1');
    const N = await make('a new device', W.base + '#join=' + link);
  // this device has said no yes to strangers yet: it is told, and asked
  await waitFor('the question', () => N.ev('[...document.querySelectorAll("button")].some((b) => b.innerText.includes("other people"))'), 120000).catch(async (e) => { throw new Error(e.message + ' ' + await N.ev('document.body.innerText.slice(0, 300)')); });
  await N.ev('[...document.querySelectorAll("button")].find((b) => b.innerText.includes("other people")).click(), 1'); await sleep(1500);
    W.errors.length = 0;
    await waitFor('the notes on the new device', async () => { await N.ev('window.ENGINE && ENGINE.syncOnce().then(() => { D = fold(); }), 1'); const t = await N.titles(); return t.includes('Letters') && t.includes('Accounts'); }, 240000).catch(async (e) => { throw new Error(e.message + ' ' + await N.ev('document.body.innerText.slice(0, 300)')); });
    say('a new device has both notes, from strangers on another network alone');
    await N.ev('EODB_OTHERS.placeOf(ENGINE.name).wipe().then(() => 1)'); say('the pieces were asked back'); assert.deepEqual(W.errors, []);
  }
} catch (e) { failed = true; console.error('FAILED', e); console.error('page errors:', W.errors.slice(0, 5)); }
await W.stop(); process.exit(failed ? 1 : 0);
