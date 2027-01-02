// whose-rows.mjs: a row belongs to whoever wrote it (whose.mjs), on the real screens: the owner's computer and an invited person's phone, in separate browsers, over a real relay on this computer.
//   node app/e2e/whose-rows.mjs            (SHOTS=<folder> keeps screenshots)
import { start, waitFor, sleep } from './devices.mjs';

let failed = 0, n = 0; const ok = (name, pass, detail = '') => { n++; if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (!pass && detail ? ' — ' + detail : '')); };
const S = await start(), who = [];
try {
  const a = await S.device(S.base, { name: 'the owner', scale: 2 }); who.push(a); await S.begin(a); await a.note('seed'); await a.ev('typeof closeM === "function" && closeM(); 1'); await a.ev('keepNow().then(() => 1)');
  const link = await a.ev(`ENGINE.share({ edit: true, routes: ${JSON.stringify(['relay:' + S.relayUrl])} }).then(async (l) => { await ENGINE.settle(); await ENGINE.syncOnce(); return l; })`);
  const c = await S.device(S.base, { name: 'the invited', width: 390, scale: 2 }); who.push(c); await S.begin(c); await c.ev(`joinGo(${JSON.stringify(link)}); 1`); await sleep(1500);
  await waitFor('the invited in the same Foldbase', async () => (await c.ev('typeof ENGINE !== "undefined" && ENGINE && ENGINE.rootPub')) === (await a.ev('ENGINE.rootPub')), 30000); await c.ready(); await c.sees('seed');
  await c.ev(`ENGINE.setProfile({ ...ENGINE.profile(), username: 'Ana' }); ENGINE.settle().then(() => 1)`);
  await a.ev(`(async () => { await appendQ('ws+', { id: 'wsx', name: 'Work' }); await appendQ('tb+', { id: 'tb1', ws: 'wsx', name: 'Parts' }); await appendQ('fld+', { tb: 'tb1', id: 'f1', n: 'Name', t: 'text' }); await appendQ('fld+', { tb: 'tb1', id: 'f2', n: 'Count', t: 'number' });
    await appendQ('row+', { tb: 'tb1', id: 'r1', v: { f1: 'Bolt', f2: 4 } }); D = fold(); render(); return 1; })()`);
  const go = (d) => Promise.all(who.map((x) => x.ev('ENGINE.settle().then(() => ENGINE.syncOnce()).then(() => 1)').catch(() => 0))).then(() => d);
  const val = (d, r, f) => d.ev(`(() => { refreshLog(); D = fold(); const t = TB('tb1'), r = t && t.r.find((x) => x.id === '${r}'); return r ? String(r.v['${f}']) : 'none'; })()`);
  const until = (what, d, r, f, v) => waitFor(what, async () => { await go(); return (await val(d, r, f)) === v; }, 30000);
  const sheet = async (d, r) => { await d.ev(`U.sel = 'tb1'; recordSheet('tb1', '${r}'); 1`); await sleep(300); return d.text(); };
  await until('the table on the phone', c, 'r1', 'f2', '4'); await c.ev(`(async () => { await appendQ('row+', { tb: 'tb1', id: 'r2', v: { f1: 'Nut', f2: 7 } }); D = fold(); render(); return 1; })()`); await until('Ana\'s row with the owner', a, 'r2', 'f2', '7');

  // she changes the owner's row, in the record as anybody would
  let t = await sheet(c, 'r1'); ok('her screen says whose the row is', t.includes('Your changes are suggestions'), t);
  await c.ev(`(() => { const i = [...document.querySelectorAll('#sheet .ff input')].find((x) => x.value === '4'); i.value = '5'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await c.says('Take back', 20000); ok('she sees what she suggested', (await c.text()).includes('You suggest')); ok('the row is as it was', await val(c, 'r1', 'f2') === '4'); await c.shot('ana-suggests');
  const wide = (d) => d.ev('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("#sheet")].every((x) => x.scrollWidth <= x.clientWidth + 1)'), tall = (d) => d.ev('[...document.querySelectorAll(".rowsugb button")].every((b) => b.getBoundingClientRect().height >= 44)');
  ok('nothing runs off the phone', await wide(c)); ok('the buttons are big enough', await tall(c)); ok('the title is the record\'s', await c.ev('document.querySelector("#sheet .shname").textContent') === 'Bolt'); ok('the notice is not over the form', await c.ev('(() => { const n = document.getElementById("snack"); if (!n) return true; return n.getBoundingClientRect().bottom <= document.getElementById("sheet").getBoundingClientRect().top; })()'));
  await waitFor('the suggestion with the owner', async () => { await go(); return a.ev('ENGINE.suggestions().length === 1'); }, 30000);
  await a.ev(`closeM(); U.sel = 'tb1'; refreshLog(); D = fold(); render(); 1`); await sleep(400); ok('a dot on the cell', await a.ev('document.querySelectorAll("td .rowdot").length === 1')); await a.shot('owner-table');
  t = await sheet(a, 'r1'); ok('the owner reads who suggests what', /Ana suggests/i.test(t) && t.includes('Count') && t.includes('5'), t); await a.shot('owner-record'); ok('on a wide screen it stands in the middle', await a.ev('(() => { const r = document.getElementById("sheet").getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 3 && r.top > 16; })()'));   // regex-ok: asserting on our own label
  await a.press('Use'); await until('used, on the phone too', c, 'r1', 'f2', '5'); ok('Use changes the row for both', await val(a, 'r1', 'f2') === '5'); ok('nothing is left to answer', await c.ev('ENGINE.suggestions().length === 0'));

  // the owner changes hers from the table, and she says no
  await a.ev(`closeM(); U.sel = 'tb1'; render(); startEdit('r2', 'f2', 'number', 'tb1'); commit('9', 'r2', 'f2', 'number', 'tb1'); 1`); await sleep(500); ok('the owner\'s own change to her row is a suggestion', await val(a, 'r2', 'f2') === '7' && (await a.ev('document.getElementById("snack")?.textContent || ""')).includes('Suggested to Ana'));
  await waitFor('it reaches her', async () => { await go(); return c.ev('ENGINE.suggestions().some((s) => s.forMe)'); }, 30000); await sheet(c, 'r2'); await c.shot('ana-asked'); await c.press('Dismiss'); await waitFor('answered', async () => { await go(); return a.ev('ENGINE.suggestions().length === 0'); }, 30000); ok('Dismiss leaves her row as it was', await val(a, 'r2', 'f2') === '7');

  // the owner takes her row out of the table
  t = await sheet(a, 'r2'); ok('the owner is offered Hide for everyone, not Delete', t.includes('Hide for everyone') && !t.includes('Delete'), t); await a.shot('owner-hides'); await a.press('Hide for everyone');
  ok('gone from the owner\'s table', await val(a, 'r2', 'f2') === 'none'); await waitFor('she is told', async () => { await go(); return c.ev('ENGINE.hiddenByOwner().size === 1'); }, 30000);
  t = await sheet(c, 'r2'); ok('she still has it, and it says it is hidden', t.includes('Hidden from everyone else') && await val(c, 'r2', 'f2') === '7', t); await c.shot('ana-hidden');

  // she deletes hers, and the owner cannot bring it back
  const eid = await c.ev('LOG.find((e) => e.op === "row+" && e.body.id === "r2").id'); await c.ev(`trash('${eid}', 'record').then(() => 1)`); ok('she deletes her own', await val(c, 'r2', 'f2') === 'none');
  await go(); await go(); await a.ev(`(async () => { for (const e of ENGINE.view().filter((x) => x.op === 'retract' && (x.body.of === '${eid}'))) await appendQ('retract', { of: e.id, why: 'restore' }); return 1; })()`); await go(); await go(); await sleep(500);
  ok('and it stays deleted, whatever the owner restores', await val(a, 'r2', 'f2') === 'none' && await val(c, 'r2', 'f2') === 'none');
  ok('no errors on either page', S.errors.length === 0, S.errors.join(' | ').slice(0, 400));
} catch (e) { failed++; console.log('FAIL ' + e.message); for (const d of who) console.log('  ' + d.name + ': ' + String(await d.where().catch(() => '?')).slice(0, 500)); }
console.log(`${n - failed} of ${n}`); await S.stop(); process.exit(failed ? 1 : 0);
