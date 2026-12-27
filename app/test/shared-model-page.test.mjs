// The two places a model is chosen in the page, and what they show of the models devices of the space share (agent-door.mjs): the Code panel and the
// "Ask a model" step of an automation. The page's own code is cut out of index.html and run against a real space, with a small stand-in for the document.
// What would show it wrong: a shared model missing from a picker; a shared model used without the person having been told what is kept; a panel that
// still offers an address and a key once a shared model is chosen.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as AgentDoor from '../agent-door.mjs';
import { serveOnce } from '../infer.mjs';
import { recordAsks } from '../infer.mjs';
const ASKED = []; recordAsks((r) => ASKED.push(r));   // nothing is asked unless it is written down first

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(process.env.PAGE_HTML || path.join(app, 'index.html'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const CODE = between('/* ---- the coding agent in this page', 'async function agentAdopt'), FIELD = between('function autoField(', '/* a new step takes the result');

const spaces = [];
after(() => { for (const s of spaces) s.close(); });
/** a space where this device says it serves `models` (none: says nothing) */
async function spaceServing(models) {
  const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); spaces.push(s);
  if (models.length) await serveOnce(s, { generate: { def: models[0], async models() { return models; }, async generate() { return { text: '' }; } } });   // as a node says it, key and all
  return s;
}
function world(engine) {
  const kept = new Map(), els = {}, sheet = { innerHTML: '' }, modal = { classList: { add() {}, remove() {} } };
  const cx = {
    ENGINE: engine, U: { chatBackend: 'model' }, D: { tb: [], ws: [] }, window: null,
    document: { getElementById: (id) => (id === 'sheet' ? sheet : id === 'modal' ? modal : els[id] || null) },
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    ic: () => '', esc: (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),   // regex-ok: escaping markup
    isDev: () => false, ocConfig: () => null, openOcPanel() {}, closeM() {}, render() {},
  };
  cx.window = cx; cx.window.AgentDoor = AgentDoor;
  vm.createContext(cx);
  const run = (code) => vm.runInContext(code, cx);
  run(CODE); run('let AUTO={nodes:[]};'); run(FIELD);
  return { cx, run, els, sheet, saved: () => JSON.parse(kept.get('eodb-agent') || 'null') };
}

test('with no shared model, the Code panel asks for an address as it did, and offers no picker', async () => {
  const w = world(await spaceServing([]));
  const html = w.run('codePanel()');
  assert.match(html, /id="agurl"/);
  assert.match(html, /id="agmodel"/);
  assert.ok(!html.includes('agfrom') && !html.includes('agkeep'));
});

test('a shared model is offered by name and device; choosing it puts the address and key away and says what is kept', async () => {
  const w = world(await spaceServing(['qwen2.5-coder:1.5b']));
  const first = w.run('codePanel()');
  assert.match(first, /id="agfrom"/);
  assert.match(first, /<option value="qwen2\.5-coder:1\.5b">qwen2\.5-coder:1\.5b · this device<\/option>/);
  assert.match(first, /id="agurl"/, 'an address is still what is chosen until a shared one is');
  w.run("codeFrom('qwen2.5-coder:1.5b')");
  const chosen = w.sheet.innerHTML;
  assert.ok(!chosen.includes('id="agurl"') && !chosen.includes('id="agkey"'), 'nothing to type for a shared model');
  assert.match(chosen, /id="agkeep">/, 'a tick, not yet ticked');
  assert.match(chosen, /Files it reads are kept in this Foldbase, sealed to the device running the model/);
});

test('it is not used until the box is ticked', async () => {
  const w = world(await spaceServing(['m:1']));
  Object.assign(w.els, { agfrom: { value: 'm:1' }, agkeep: { checked: false }, agroot: { value: 'code' } });
  w.run('codeSave()');
  assert.equal(w.saved(), null);
  assert.equal(w.cx.U.chatBackend, 'model');
  assert.match(w.cx.U.codeSays, /Tick the box/);
  w.els.agkeep.checked = true;
  w.run('codeSave()');
  assert.deepEqual(w.saved(), { space: true, kept: w.run('spaceMark()'), model: 'm:1', root: 'code' });
  assert.equal(w.cx.U.chatBackend, 'code');
  assert.equal(w.run('agentReady(agentCfg())'), true);
});

test('a tick given in one space is not a tick in another: the model is offered again, unticked', async () => {
  const w = world(await spaceServing(['m:1']));
  Object.assign(w.els, { agfrom: { value: 'm:1' }, agkeep: { checked: true }, agroot: { value: 'code' } });
  w.run('codeSave()');
  assert.equal(w.run('agentReady(agentCfg())'), true, 'control: ticked here');
  w.cx.ENGINE = await spaceServing(['m:1']);   // another space, the same model shared in it
  w.cx.U.codeFrom = null; w.cx.U.chatBackend = 'model';
  assert.equal(w.run('agentReady(agentCfg())'), false);
  const html = w.run('codePanel()');
  assert.match(html, /<option value="m:1" selected>/);
  assert.match(html, /id="agkeep">/, 'not ticked');
  w.run('codeUse()');
  assert.equal(w.cx.U.chatBackend, 'model', 'the Code chip opens the panel rather than use it');
});

test('a chosen model no device shares now is said to be so, not silently swapped', async () => {
  const w = world(await spaceServing([]));
  w.run("agentSet({space:true,kept:spaceMark(),model:'gone:1',root:'workspace'})");
  const html = w.run('codePanel()');
  assert.match(html, /gone:1 · not shared now/);
});

test('an automation\'s Ask a model step offers the shared models; other fields are as they were', async () => {
  const w = world(await spaceServing(['m:1', 'n:2']));
  const field = w.run("autoField({type:'model',fields:{model:'n:2'}},['model','text','a model name'])");
  assert.match(field, /^<select data-k="model"/);
  assert.match(field, /<option value="">any shared model<\/option>/);
  assert.match(field, /<option value="n:2" selected>n:2 · this device<\/option>/);
  assert.match(w.run("autoField({type:'http',fields:{}},['model','text','x'])"), /^<input /);
  const none = world(await spaceServing([]));
  assert.match(none.run("autoField({type:'model',fields:{}},['model','text','a model name'])"), /^<input data-k="model"/);
});
