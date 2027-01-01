// ai-settings.mjs: Settings, AI, in a real browser, with a real unlocked Foldbase beside it: the road, what an AI sees, a pass made on the screen and used.   node app/e2e/ai-settings.mjs   (SHOTS=<folder> keeps screenshots)
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { start, waitFor } from './devices.mjs';
import { Session } from '../connect/session.mjs';
import { makeKeeper, askKeeper, doorOf } from '../connect/keeper.mjs';
import { createTable, addRows } from '../connect/data.mjs';
import { shape } from '../test/_eot.mjs';

const WORDS = 'made up words for this test', tmp = await mkdtemp(path.join(tmpdir(), 'e2e-ai-')), dir = path.join(tmp, 's');
const session = new Session({ dir, words: WORDS, write: true, syncMs: 3_600_000 }), space = await session.create({ name: 'Rentals' });
createTable(space, { name: 'Tenants', fields: [{ name: 'Name' }, { name: 'Rent', type: 'number' }] }); await addRows(space, { table: 'Tenants', rows: [{ Name: 'Ada Quillon', Rent: 900 }] }); await space.settle();
const keeper = await makeKeeper(session, { judge: async (ts) => ts.map(() => []) }); await keeper.listen({ idleMs: 0 });
let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass || !detail ? '' : ' — ' + String(detail).slice(0, 500))); };
const S = await start({ env: { EODB_NO_BRIDGES: '', FOLDBASE_DIR: dir } });
try {
  const a = await S.device(S.base, { name: 'mine', width: 1280 }); await S.begin(a); await a.note('alpha note');
  const text = (sel) => a.ev(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`), go = (d) => d.ev("U.setsec = 'ai'; goSection('profile'); 1");
  await a.ev("ENGINE.landTable({ name: 'Tenants', columns: ['Name', 'Rent'], rows: [{ Name: 'Ada Quillon', Rent: 900 }], ws: 'w1' }); refreshLog(); D = fold(); 1"); await waitFor('the table', () => a.ev("Relational.materialize(ENGINE.view()).tables.length > 0")); await go(a);
  await waitFor('what it sees', async () => /INS·Figure row/.test(await text('#aisees'))); const sees = await text('#aisees');
  ok('the road has its four stops', (await a.ev("document.querySelectorAll('.airoad li').length")) === 4); ok('beside the real row, the AI\'s has no word of it', !/Quillon|Tenants|Ada/.test(sees) && /Ada Quillon/.test(await text('.aisees')), sees);
  ok('it is Elinor who reads it, and no archon is named', /Elinor/.test(await text('.airoad')) && !/Gary/.test(await text('#assistantcard')));
  ok('five ways in', (await a.ev("document.querySelectorAll('.aiways button').length")) === 5); await a.shot('ai-settings');
  await a.ev("fetch('./pair/bridge', { method: 'POST', headers: { authorization: 'Bearer e2e-bridge' } }).then((r) => r.status)");
  await a.ev("[...document.querySelectorAll('.aiways button')].find((b) => b.innerText.includes('Claude Code')).click(); 1");
  const make = (w) => a.ev(`document.getElementById('aiwords').value = ${JSON.stringify(w)}; document.querySelector('.aistep form button').click(); 1`);
  ok('before a pass the text says where it goes', /LEASE_TOKEN=LEASE /.test(await text('#aitext'))); await make('some other words'); await waitFor('not the words', async () => /not the words/.test(await text('#assistantcard')));
  await make(WORDS); await waitFor('the pass', async () => /fbl_/.test(await text('#aitext'))); const token = /fbl_[A-Za-z0-9_-]+/.exec(await text('#aitext'))[0]; await a.shot('ai-settings-pass');
  ok('the words are nowhere in the page', !(await a.ev(`document.documentElement.innerHTML.includes(${JSON.stringify(WORDS)})`))); ok('the pass is kept nowhere on the device', !(await a.ev(`JSON.stringify({ ...localStorage, ...sessionStorage }).includes(${JSON.stringify(token)})`)));
  const o = await askKeeper(doorOf(dir), { op: 'ask', lease: token, tool: 'space_overview', args: {} }); ok('and it opens the gate, in EOT', shape(o).tables.length === 1 && !/Tenants/.test(o.eot), o.eot);
  await a.ev("document.documentElement.dataset.theme = 'light'; 1"); await a.shot('ai-settings-light');
  await a.ev("[...document.querySelectorAll('.aiways button')].find((b) => b.innerText.includes('Model by key')).click(); 1"); ok('a model by key opens its sheet', await a.ev("!!document.getElementById('exturl')"));
  const b = await S.device(S.base, { name: 'phone', width: 390 }); await S.begin(b); await go(b); await b.ev("assistantWay('apps'); 1"); ok('nothing is wider than a phone', await b.ev('document.documentElement.scrollWidth <= innerWidth')); await b.shot('ai-settings-phone');
  ok('no errors on the page', !S.errors.length, S.errors.join(' | '));
} catch (e) { failed++; console.log('FAIL ' + e.message.slice(0, 600) + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); keeper.close(); await session.close(); await rm(tmp, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
