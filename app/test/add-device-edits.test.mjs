// The ways of adding a device whose screen says it can change things must give it a device that can: Devices > "Add a device or person",
// "Email a link to your phone", "By file" with a password, and the link the page makes quietly on opening (shown under Sharing as one that can change things).
// The page's own functions (index.html) run in a vm over a REAL new Foldbase, and a second real device opens what they hand out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { openFileLink } from '../space-file.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import { RULES } from '../hyphae/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const quietLine = page.split('\n').find((l) => l.includes('ENGINE.role===\'founder\'&&ENGINE.sharing&&!ENGINE.byHandOnly)ENGINE.share('));
assert.ok(quietLine, 'the quiet link made on opening is no longer there');
const QUIET = quietLine.slice(quietLine.indexOf('ENGINE.share('), quietLine.indexOf('.then('));
const CODE = [line('async function shareSpace('), between('async function makeEmailLink(', '/* ---- by file'), between('async function makeFile(', 'const madeFile=')].join('\n');

const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

/** a new Foldbase as the page makes one (its rules copied from a new person's defaults: only I add people), with the page's code over it */
async function founder() {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'w1', name: 'Work' });
  for (const [rule, def] of Object.entries(RULES)) await RS.setRule(A, rule, def.start);
  await A.settle();
  const els = { epw: { value: 'eight chars' }, epw2: { value: 'eight chars' }, eout: {}, fout: {}, fpwbox: { hidden: false }, fpw: { value: 'eight chars' }, fpw2: { value: 'eight chars' } };
  const cx = vm.createContext({
    ENGINE: A, U: {}, window: {}, DEFAULT_ROUTES: [`relay:${r.url}`], NO_LINK: '', OLDTOO: '', HANDED: null, EODB_FILE: { EXTENSION: '.foldbase' }, EODB_LINK: { sealLink: async (l) => l },
    linkBase: () => 'https://example.test/', mailShareOk: () => true, guard: () => false, confirm: () => true, joinUrl: (l) => l, render() {}, storebar() {}, alert(m) { throw new Error(String(m)); },
    esc: (s) => String(s), ic: () => '', encodeURIComponent, showMade() {}, document: { getElementById: (id) => els[id] || null },
  });
  vm.runInContext(CODE, cx);
  return { A, cx, run: (src) => vm.runInContext(src, cx) };
}
const joins = async (A, link) => { const G = await open({ join: link }); await G.syncOnce(); await A.syncOnce(); await G.syncOnce(); return G; };

test('a plain link on a new Foldbase is view only (the control: the rules give that, so the page must ask for more)', async () => {
  const { A, cx } = await founder();
  const G = await joins(A, await A.share({ routes: cx.DEFAULT_ROUTES }));
  assert.equal(G.mirror, true);
});

test('Devices > "Add a device or person": the device that opens the link can change things', async () => {
  const { A, cx, run } = await founder();
  await run('shareSpace()');
  assert.ok(A.shareEnds && A.shareEnds > new Date().toISOString(), 'the Sharing card can still say when the link ends');
  const G = await joins(A, cx.U.shareLink);
  assert.equal(G.mirror, false, 'the screen says whoever opens it can change things');
});

test('"Email a link to your phone": the phone can change things', async () => {
  const { A, cx, run } = await founder();
  await run('makeEmailLink()');
  const G = await joins(A, cx.U.shareLink);
  assert.equal(G.mirror, false);
});

test('"By file" with a password: the file carries a link that follows the rules (as its sheet says), not the maker\'s own standing way in', async () => {
  const { A, cx, run } = await founder();
  await run('makeFile()');
  const bytes = new Uint8Array(await cx.HANDED.blob.arrayBuffer());
  const G = await open({ join: await openFileLink(bytes, 'eight chars'), file: bytes });
  const arrival = RS.viewOf(A).arrival;
  assert.equal(G.mirror, arrival !== 'writes', `the rules say '${arrival}'`);
});

test('the link made quietly on opening, shown under Sharing as one that can change things, can', async () => {
  const { A, cx, run } = await founder();
  await run('shareSpace()');                                     // a link was handed out before, so the quiet one finds it
  const l = await run(QUIET);
  assert.ok(l, 'the quiet link was made');
  const G = await joins(A, l);
  assert.equal(G.mirror, false);
});
