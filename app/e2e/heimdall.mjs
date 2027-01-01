// heimdall.mjs: the Heimdall screen in a real browser, with a real unlocked Foldbase beside it and an AI on a lease.   node app/e2e/heimdall.mjs   (SHOTS=<folder> keeps screenshots)
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { start, waitFor } from './devices.mjs';
import { Session } from '../connect/session.mjs';
import { makeKeeper, askKeeper, doorOf } from '../connect/keeper.mjs';
import { createTable, addRows } from '../connect/data.mjs';
import { shape } from '../test/_eot.mjs';

const WORDS = 'made up words for this test', tmp = await mkdtemp(path.join(tmpdir(), 'e2e-heim-')), dir = path.join(tmp, 's');
const session = new Session({ dir, words: WORDS, write: true, syncMs: 3_600_000 }), space = await session.create({ name: 'Rentals' });
createTable(space, { name: 'Tenants', fields: [{ name: 'Name' }, { name: 'Mail', type: 'email' }, { name: 'Rent', type: 'number' }] });
await addRows(space, { table: 'Tenants', rows: [{ Name: 'Ada Quillon', Mail: 'ada@made-up.example', Rent: 900 }] }); await space.settle();
const keeper = await makeKeeper(session, { judge: async (ts) => ts.map(() => []) }); await keeper.listen({ idleMs: 0 });
const at = doorOf(dir), say = (m) => askKeeper(at, m), { lease } = await say({ op: 'lease', words: WORDS, agent: 'Claude', expires: Date.now() + 7200e3 });
const o = await say({ op: 'ask', lease, tool: 'space_overview', args: {} }); await say({ op: 'ask', lease, tool: 'query', args: { table: shape(o).tables[0].name } });
await say({ op: 'ask', lease, tool: 'read_file', args: {} }).catch(() => {}); await say({ op: 'ask', lease: 'none', tool: 'query', args: {} }).catch(() => {});

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass || !detail ? '' : ' — ' + detail)); };
const S = await start({ env: { EODB_NO_BRIDGES: '', FOLDBASE_DIR: dir } });
try {
  const a = await S.device(S.base, { name: 'mine', width: 1280 }); await S.begin(a); await a.note('alpha note');
  const main = () => a.ev('document.getElementById("main").innerText'), words = async (w) => { await a.ev(`document.getElementById('hmwords').value = ${JSON.stringify(w)}; document.querySelector('.hmwords button').click(); 1`); };
  await a.ev("aiNoted('chat', 'gemma'); goSection('heimdall'); 1");
  await waitFor('the screen', async () => /AI looked in here once/.test(await main())); ok('the app\'s own question is there before any words', /gemma/.test(await main()));
  await words(WORDS); await waitFor('why not', async () => /not paired/.test(await main())); ok('a browser without the server\'s key is refused', !/Claude/.test(await main()));
  await a.ev("fetch('./pair/bridge', { method: 'POST', headers: { authorization: 'Bearer e2e-bridge' } }).then((r) => r.status)");
  await words('some other words'); await waitFor('not the words', async () => /not the words/.test(await main())); ok('wrong words show nothing', !/Claude/.test(await main()));
  await words(WORDS); await waitFor('the pass', async () => /1 open pass/.test(await main())); const t = await main();
  ok('looks, pass, stopped and an unbroken record', /looked in here 3 times/.test(t) && /2 stopped/.test(t) && /Record intact/.test(t), t); ok('no word of the space is on it', !/Quillon|Tenants|made-up/.test(t));
  ok('the words are nowhere in the page', !(await a.ev(`document.documentElement.innerHTML.includes(${JSON.stringify(WORDS)}) || JSON.stringify({ ...localStorage, ...sessionStorage }).includes(${JSON.stringify(WORDS)})`)));
  await a.ev(`[...document.querySelectorAll('.hmrow')].find((b) => b.innerText.includes('Read a table')).click(); 1`); await a.shot('heimdall');
  await a.ev("document.documentElement.dataset.theme = 'light'; 1"); await a.shot('heimdall-light');
  await a.ev("heimFilter('Stopped'); 1"); ok('a filter', (await a.ev('document.querySelectorAll(".hmrow").length')) === 2);
  await say({ op: 'lease', words: WORDS, agent: 'Quiet', expires: Date.now() + 7200e3 }); await waitFor('a pass nobody used', () => a.ev('!!document.querySelector(".hmtile .hmend")'), 30000);
  await a.ev("document.querySelector('.hmtile .hmend').click(); 1"); await waitFor('that one ended', async () => /1 open pass/.test(await main())); ok('a pass not used today can be ended too', !/Quiet/.test(await main()));
  await a.ev("heimFilter('AI'); 1"); await a.ev("[...document.querySelectorAll('.hmrow')].find((b) => b.innerText.includes('Read a table')).click(); 1"); await a.ev("document.querySelector('.hmside .hmend').click(); 1"); await waitFor('ended', async () => /0 open passes/.test(await main()));
  ok('End really ends it', await say({ op: 'ask', lease, tool: 'space_overview', args: {} }).then(() => false, (e) => /ended by the owner/.test(e.message)));
  ok('its address opens it again', (await a.ev('location.hash')).includes('at=heimdall'));
  keeper.close(); await waitFor('locked', async () => /See AIs that use a pass/.test(await main()), 30000); ok('locked: what was shown is taken away', !/Claude/.test(await main()));
  const b = await S.device(S.base, { name: 'phone', width: 390 }); await S.begin(b); await b.ev("aiNoted('chat', 'gemma'); goSection('heimdall'); 1"); await waitFor('the phone', () => b.ev('!!document.querySelector(".hmin")'));
  ok('nothing is wider than a phone', await b.ev('document.documentElement.scrollWidth <= innerWidth')); await b.shot('heimdall-phone');
  ok('no errors on the page', !S.errors.length, S.errors.join(' | ').slice(0, 400));
} catch (e) { failed++; console.log('FAIL ' + e.message.slice(0, 600) + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); try { keeper.close(); } catch { /* closed */ } await session.close(); await rm(tmp, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
