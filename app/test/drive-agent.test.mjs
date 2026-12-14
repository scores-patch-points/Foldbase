// drive-agent.cjs: driving the Drive page to write sealed files there, with the parts that make it robust held
// separately from the UI itself: the commit record goes last, nothing is trashed before its replacement is
// confirmed, a step is retried with backoff, and the local model may only choose among the controls the page shows.
// What would show it wrong: an index uploaded before its parts, a file trashed after a failed pack, a click on
// something the model made up, or a batch that "succeeds" without Drive confirming it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeAgent, loadHints, saveHint } = require('../../desktop/drive-agent.cjs');

function fakeDrive({ findFails = {}, toast = (said) => said, candidates = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'File upload' }] } = {}) {
  const log = [], seen = {};
  let armed = false, said = '1 upload complete', groundSig = 'g0';
  return {
    log,
    async go(url) { log.push(['go', url]); },
    async find(text) { log.push(['find', text]); const n = seen[text] = (seen[text] || 0) + 1; return n <= (findFails[text] || 0) ? null : { x: 1, y: 1, text }; },
    async click(at) { log.push(['click', at.text]); if (at.text === 'Upload file' || at.text === 'Continue') groundSig = 'g' + (Number(groundSig.slice(1)) + 1); },
    async armChooser() { armed = true; },
    async setFiles(file) { log.push(['setFiles', file]); const ok = armed; armed = false; if (ok) said = '1 upload complete'; return ok; },
    async toast() { return toast(said); },
    async candidates() { return candidates; },
    async boxOf(i) { const c = candidates.find((x) => x.i === i) || {}; return { x: i, y: i, text: c.text || '', aria: c.aria || '', role: c.role || '' }; },
    async selectByName(n) { log.push(['select', n]); said = '1 item moved to trash'; },
    async host() { return 'site.example'; },
    async language() { return 'en'; },
    async ground() { return groundSig; },
  };
}

test('a batch: every part first, the index LAST, and nothing is a batch until Drive confirms each upload', async () => {
  const d = fakeDrive(), journal = [];
  const agent = makeAgent({ driver: d, journal: (x) => journal.push(x), toastMs: 300 });
  const out = await agent.commitBatch({ parts: ['seg-1', 'seg-2'], index: 'batch-1.idx' });
  assert.deepEqual(out, { parts: 2, index: 'batch-1.idx' });
  const uploaded = d.log.filter((x) => x[0] === 'setFiles').map((x) => x[1]);
  assert.deepEqual(uploaded, ['seg-1', 'seg-2', 'batch-1.idx'], 'the commit record is written last');
  assert.ok(journal.every((x) => x.ok), 'every step succeeded');
});

test('a rewrite: the new pack is confirmed first; only then are old files trashed; a failed pack trashes nothing', async () => {
  const d = fakeDrive(), agent = makeAgent({ driver: d, toastMs: 300 });
  const out = await agent.rewrite({ pack: 'pack-new', drop: ['old-1', 'old-2'] });
  assert.deepEqual(out, { pack: 'pack-new', trashed: ['old-1', 'old-2'] });
  const order = d.log.filter((x) => x[0] === 'setFiles' || x[0] === 'select').map((x) => x[1]);
  assert.equal(order[0], 'pack-new');
  assert.deepEqual(order.slice(1), ['old-1', 'old-2']);

  const bad = fakeDrive({ toast: () => 'upload failed' });
  const agent2 = makeAgent({ driver: bad, attempts: 2, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent2.rewrite({ pack: 'pack-new', drop: ['old-1'] }), /upload/);
  assert.deepEqual(bad.log.filter((x) => x[0] === 'select'), [], 'nothing is trashed when the replacement was not confirmed');
});

test('a step that is not there yet is retried, and the retry is what makes it work', async () => {
  const d = fakeDrive({ findFails: { New: 1 } });
  const agent = makeAgent({ driver: d, attempts: 3, backoffMs: 1, toastMs: 300 });
  await agent.upload('f1');
  assert.equal(d.log.filter((x) => x[0] === 'click' && x[1] === 'New').length, 1, 'found on the second look, clicked once');
});

test('the ordinary matching does most of the work: when the goal\'s own words name a control, the model is never asked', async () => {
  let asked = null;
  const smart = { ask: async (model, prompt) => { asked = prompt; return '1'; } };
  const d = fakeDrive({ findFails: { 'File upload': 99 } });   // the exact finder fails; the words still match
  const agent = makeAgent({ driver: d, smart, attempts: 1, backoffMs: 1, toastMs: 300 });
  await agent.upload('f1');
  assert.equal(asked, null, 'no model call');
  assert.ok(d.log.some((x) => x[0] === 'click' && x[1] === 'File upload'), 'the control the words named was clicked');
});

test('learning: a renamed control is found by the model ONCE; the verified choice becomes a hint the next run uses without the model', async () => {
  const renamed = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'Upload file' }];   // the UI changed: "File upload" is now "Upload file"
  let asks = 0;
  const ask = async () => { asks++; return '1'; };   // 'Upload file' ranks first for 'File upload'
  const hints = new Map(), learned = [];
  const learn = (x) => learned.push(x);
  const run = () => { const d = fakeDrive({ findFails: { 'File upload': 99 }, candidates: renamed }); return { d, agent: makeAgent({ driver: d, smart: { ask }, hints, learn, attempts: 1, backoffMs: 1, toastMs: 300 }) }; };
  const one = run(); await one.agent.upload('f1');
  assert.equal(asks, 0, 'the words matched it: no model');
  assert.deepEqual(hints.get('site.example :: file-upload'), { text: 'Upload file', aria: '', role: 'menuitem' }, 'the verified choice was kept, for this site');
  assert.deepEqual(learned.map((x) => x.goal), ['site.example :: file-upload']); assert.equal(learned[0].concept, 'file-upload', 'the referent is the concept, not the words');
  const two = run(); await two.agent.upload('f2');
  assert.equal(asks, 0, 'the second run used the hint');
  assert.ok(two.d.log.some((x) => x[0] === 'click' && x[1] === 'Upload file'), 'it clicked the renamed control');
});

test('a guess that does not verify is not learned: the upload failed, so nothing is kept', async () => {
  const renamed = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'Upload file' }];
  const hints = new Map(), d = fakeDrive({ findFails: { 'File upload': 99 }, candidates: renamed, toast: () => 'upload failed' });
  const agent = makeAgent({ driver: d, smart: { ask: async () => '1' }, hints, attempts: 1, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent.upload('f1'));
  assert.equal(hints.size, 0, 'Drive never confirmed it, so it is not remembered');
});

test('the hints outlive the run: written as lines, read back by the next launch, a broken line skipped', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hints-')), 'drive-hints.jsonl');
  saveHint(file, fs, { goal: 'File upload', control: { text: 'Upload file' } });
  saveHint(file, fs, { goal: 'New', control: { text: 'Create' } });
  fs.appendFileSync(file, '{"goal": broken\n');
  const hints = loadHints(file, fs);
  // each line is kept twice: under its literal goal, and under the CONCEPT (the referent), so it can loop onto another site
  assert.deepEqual(hints.get('File upload'), { text: 'Upload file' });
  assert.deepEqual(hints.get('file-upload'), { text: 'Upload file' });
  assert.deepEqual(hints.get('new'), { text: 'Create' });
});

test('a chooser-verified upload learns too: the pick is kept once the file chooser opened', async () => {
  const renamed = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'input', text: 'input file' }];
  const hints = new Map(), d = fakeDrive({ findFails: { 'File upload': 99 }, candidates: renamed });
  const agent = makeAgent({ driver: d, smart: { ask: async () => '1' }, hints, attempts: 1, backoffMs: 1, toastMs: 300 });
  assert.equal(await agent.upload('f1', { verify: 'chooser' }), 'the file chooser opened');
  assert.deepEqual(hints.get('site.example :: file-upload'), { text: 'input file', aria: '', role: 'input' });
});

test('the ground decides: a figure that changes nothing is not offered again, and the one that changes it is learned', async () => {
  // the page's real sign-in is labelled "Continue": the words point at "Sign in", which does nothing there
  const candidates = [{ i: 1, role: 'button', text: 'Continue' }, { i: 2, role: 'button', text: 'Sign in' }];
  const prompts = [];
  const ask = async (model, prompt) => { prompts.push(prompt); return '1'; };   // with "Sign in" excluded, only "Continue" is left
  const d = fakeDrive({ candidates, findFails: { 'sign in': 99 } });
  const hints = new Map();
  const agent = makeAgent({ driver: d, smart: { ask }, hints, attempts: 2, backoffMs: 1 });
  await agent.pick('sign in', {});
  assert.deepEqual(d.log.filter((x) => x[0] === 'click').map((x) => x[1]), ['Sign in', 'Continue'], 'the words picked first; it changed nothing, so the next try picked another');
  const picks = prompts.filter((p) => p.startsWith('You pick'));
  assert.equal(picks.length, 1, 'the model picked only once, after the ordinary matching was spent');
  assert.equal(prompts.length, 2, 'and read the goal once before that');
  assert.ok(!picks[0].includes('"Sign in"'), 'the one that changed nothing is not offered again');
  assert.deepEqual(hints.get('site.example :: sign'), { text: 'Continue', aria: '', role: 'button' }, 'the figure that changed the ground as asked is learned');
});

test('a wrong click found by its exact words is named, so it is remembered: by name AND where it sits', async () => {
  const d = fakeDrive({ candidates: [] }), rejects = [];
  d.find = async (text) => ({ x: 1, y: 1, text, where: 'nav' });
  const agent = makeAgent({ driver: d, reject: (x) => rejects.push(x), attempts: 2, backoffMs: 1 });
  await assert.rejects(agent.pick('Help'), /no control/);
  assert.deepEqual(rejects.map((x) => x.control), [{ text: 'Help', where: 'nav' }]);
  assert.equal(d.log.filter((x) => x[0] === 'click').length, 1, 'not clicked a second time');
});

test('a click that changed the ground is not remembered as wrong: it may be a step (a menu that opens)', async () => {
  const d = fakeDrive(), rejects = [];
  let n = 0; d.ground = async () => 'g' + n++;
  const agent = makeAgent({ driver: d, reject: (x) => rejects.push(x), attempts: 1, backoffMs: 1 });
  await assert.rejects(agent.pick('New', { expect: () => false }), /changed, but not as expected/);
  assert.deepEqual(rejects, []);
});

test('a click on a hidden page is never held against the control: it may not have landed', async () => {
  const d = fakeDrive({ candidates: [] }), rejects = [];
  d.find = async (text) => ({ x: 1, y: 1, text }); d.hidden = async () => true;
  const agent = makeAgent({ driver: d, reject: (x) => rejects.push(x), attempts: 1, backoffMs: 1 });
  await assert.rejects(agent.pick('Help'), /did not change/);
  assert.deepEqual(rejects, []);
});

test('a step on the way is learned as a step, not as the goal, and the next run needs no model', async () => {
  let open = false, asks = 0;
  const page = () => { open = false; const d = fakeDrive({ candidates: [{ i: 1, role: 'button', text: 'New' }] }), clicks = [];
    d.find = async (text) => (text === 'New' || (open && text === 'File upload') ? { x: 1, y: 1, text } : null);
    d.click = async (at) => { clicks.push(at.text); if (at.text === 'New') open = true; };
    d.ground = async () => (clicks.includes('File upload') ? 'done' : open ? 'menu' : 'closed');
    return { d, clicks }; };
  const hints = new Map(), smart = { ask: async () => { asks++; return '1'; } };
  const run = async () => { const p = page(); await makeAgent({ driver: p.d, smart: { ...smart, careful: false }, hints, attempts: 2, backoffMs: 1 }).pick('File upload', { expect: (after) => after === 'done' }); return p.clicks; };
  assert.deepEqual(await run(), ['New', 'File upload']);
  assert.equal(hints.get('site.example :: file-upload'), undefined, 'the step is not mistaken for the goal');
  assert.equal(hints.get('site.example :: file-step-upload').text, 'New');
  assert.deepEqual(await run(), ['New', 'File upload']);
  assert.equal(asks, 2, 'the model was needed only the first time: once to read the goal, once to pick');
});

test('a goal in any script keeps its own name in memory: two different goals never share one', () => {
  const { conceptOf } = require('../../desktop/drive-agent.cjs');
  const goals = ['上传文件', '删除所有文件', 'رفع ملف', 'Загрузить файл', 'Удалить всё', 'ファイルをアップロード', 'फ़ाइल अपलोड करें'];
  assert.equal(new Set(goals.map(conceptOf)).size, goals.length);
  assert.ok(goals.every((g) => conceptOf(g).length > 0));
  assert.equal(conceptOf('File upload'), 'file-upload', 'what was learned before is still found under the same name');
  assert.equal(conceptOf('Save the note'), 'note-save');
});

const act = async (candidates, goal, answers, opts = {}) => {
  const clicks = [], d = fakeDrive({ candidates });
  d.find = async () => null; d.click = async (at) => { clicks.push(at.text); }; let n = 0; d.ground = async () => 'g' + n++;
  await makeAgent({ driver: d, smart: { ask: async (_m, p) => answers(p), ...opts }, attempts: 1, backoffMs: 1 }).pick(goal).catch(() => {});
  return clicks;
};
const files = [{ i: 1, role: 'button', text: 'Delete all' }, { i: 2, role: 'button', text: 'Upload' }];

test('a goal in another language is read first, then matched by words: the model never picks the button', async () => {
  let picks = 0;
  const clicks = await act(files, '上传', (p) => (p.startsWith('Someone typed') ? 'Upload' : (picks++, '1')));
  assert.deepEqual(clicks, ['Upload']);
  assert.equal(picks, 0);
});

test('careful (the default): a choice that shares no word with the goal or its reading is not pressed', async () => {
  const note = [{ i: 1, role: 'button', text: 'Save as file' }], answers = (p) => (p.startsWith('Someone typed') ? 'print the page' : '1');
  assert.deepEqual(await act(note, 'imprimir', answers), []);
  assert.deepEqual(await act(note, 'imprimir', answers, { careful: false }), ['Save as file'], 'the school yard may explore');
});

test('what was learned in one language serves a goal in another: the step to the menu too', async () => {
  let open = false, picks = 0; const clicks = [], d = fakeDrive({ candidates: [{ i: 1, role: 'button', text: 'New' }] });
  d.find = async (t) => (t === 'New' ? { x: 1, y: 1, text: 'New' } : null);
  d.candidates = async () => (open ? [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'File upload' }] : [{ i: 1, role: 'button', text: 'New' }]);
  d.boxOf = async (i) => ({ x: i, y: i, text: i === 2 ? 'File upload' : 'New' });
  d.click = async (at) => { clicks.push(at.text); if (at.text === 'New') open = true; }; d.ground = async () => clicks.join();
  const hints = new Map([['site.example :: file-step-upload', { text: 'New' }]]);
  const smart = { ask: async (_m, p) => (p.startsWith('Someone typed') ? 'upload a file' : (picks++, '0')) };
  await makeAgent({ driver: d, smart, hints, attempts: 2, backoffMs: 1 }).pick('subir un archivo', { expect: () => clicks.includes('File upload') });
  assert.deepEqual(clicks, ['New', 'File upload']); assert.equal(picks, 0, 'no button was chosen by the model');
});

test('the reading step is told the page\'s language and is not shown the buttons; an undeclared language is asked about first', async () => {
  const run = async (tag) => { const prompts = [], d = fakeDrive({ candidates: files }); d.find = async () => null; d.language = async () => tag;
    await makeAgent({ driver: d, smart: { ask: async (_m, p) => { prompts.push(p); return p.startsWith('What language') ? 'German' : p.startsWith('Someone typed') ? 'qqq' : '0'; } }, attempts: 1, backoffMs: 1 }).pick('zzz').catch(() => {});
    return prompts; };
  const declared = await run('de');
  assert.ok(declared[0].startsWith('Someone typed') && declared[0].includes('in German') && !declared[0].includes('Delete all'));
  const silent = await run('');
  assert.ok(silent[0].startsWith('What language') && silent[1].includes('in German'));
});

test('the prompt claims an order only when there is one', async () => {
  const prompts = [];
  await act(files, 'zzz', (p) => { prompts.push(p); return p.startsWith('Someone typed') ? 'qqq' : '0'; });
  assert.ok(!prompts.at(-1).includes('ordered by how much'));
});

test('every failed try is kept, and no reader takes it as a thing to do or to avoid', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { saveFailure, loadRejects } = require('../../desktop/drive-agent.cjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hints-')), 'log.jsonl');
  const d = fakeDrive(); let n = 0; d.ground = async () => 'g' + n++;   // the click changes the page, but not as asked: not a reject
  const agent = makeAgent({ driver: d, fail: (x) => saveFailure(file, fs, x), reject: () => assert.fail('not a reject'), attempts: 2, backoffMs: 1 });
  await assert.rejects(agent.pick('New', { expect: () => false }));
  const kept = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(kept.length, 2, 'one for each try');
  assert.ok(kept.every((x) => x.failed && x.why && x.said === 'New'));
  assert.equal(kept[0].tried.text, 'New'); assert.equal(kept[1].tried, undefined, 'the second try found nothing left to press, and says so');
  assert.equal(loadHints(file, fs).size, 0); assert.equal(loadRejects(file, fs).size, 0);
});

const asking = async (person, { answers = (p) => (p.startsWith('Someone typed') ? 'qqq' : '2'), hints = new Map(), goal = 'zzz' } = {}) => {
  const clicks = [], questions = [], d = fakeDrive({ candidates: [{ i: 1, role: 'button', text: 'Alpha' }, { i: 2, role: 'button', text: 'Beta' }, { i: 3, role: 'button', text: 'Gamma' }, { i: 4, role: 'button', text: 'Delta' }] });
  d.find = async (t) => (['Alpha', 'Beta', 'Gamma', 'Delta'].includes(t) ? { x: 1, y: 1, text: t } : null);
  d.click = async (at) => { clicks.push(at.text); }; let n = 0; d.ground = async () => 'g' + n++;
  const agent = makeAgent({ driver: d, smart: { ask: async (_m, p) => answers(p) }, hints, attempts: 2, backoffMs: 1, choose: async (g, options) => { questions.push(options); return person(options); } });
  await agent.pick(goal).catch(() => {});
  return { clicks, questions, hints };
};

test('a guess is asked about, not pressed: the model\'s guess is offered first, three at most, and the answer is learned', async () => {
  const one = await asking((options) => options[1]);
  assert.equal(one.questions.length, 1);
  assert.equal(one.questions[0].length, 3);
  assert.equal(one.questions[0][0], 'Beta', 'the model guessed number 2');
  assert.deepEqual(one.clicks, [one.questions[0][1]], 'only what the person picked was pressed');
  const two = await asking(() => assert.fail('not asked twice'), { hints: one.hints });
  assert.deepEqual(two.clicks, one.clicks, 'the same words are now known');
});

test('"none of these" presses nothing and is not asked again', async () => {
  const r = await asking(() => null);
  assert.deepEqual(r.clicks, []);
  assert.equal(r.questions.length, 1);
});

test('what the words name is pressed without a question', async () => {
  const r = await asking(() => assert.fail('no question'), { goal: 'Gamma' });
  assert.deepEqual(r.clicks, ['Gamma']);
});

test('a rejected line is read back as a reject, never as a hint', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { saveReject, loadRejects } = require('../../desktop/drive-agent.cjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hints-')), 'log.jsonl');
  saveReject(file, fs, { goal: 'a.example :: help', control: { text: 'Help', where: 'nav' } });
  assert.equal(loadHints(file, fs).size, 0);
  assert.deepEqual([...loadRejects(file, fs).get('a.example :: help')], ['Help [in nav]']);
});

test('the model cannot make something up: an answer that names no control clicks nothing', async () => {
  const candidates = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'Open' }];   // none of them is about uploading
  const smart = { ask: async () => '99' };
  const d = fakeDrive({ findFails: { 'File upload': 99 }, candidates });
  const agent = makeAgent({ driver: d, smart, attempts: 1, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent.upload('f1'), /not on the page/);
  assert.ok(!d.log.some((x) => x[0] === 'click' && x[1] !== 'New'), 'nothing invented was clicked (New is the menu it must open first)');
});
