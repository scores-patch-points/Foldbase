// What a person has to download before the app can do anything. A phone that scans a code downloads all of it before it starts to connect, so a large file added to the page's startup is seconds on that screen.
// What would show it wrong: a heavy file back in a script tag; the fact-checker not being there when a researched answer is graded; a failed download of it breaking the answer, or never being tried again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = new URL('../', import.meta.url);
const page = fs.readFileSync(new URL('index.html', app), 'utf8');
const scripts = page.split('<script src="').slice(1).map((s) => s.slice(0, s.indexOf('"'))).filter((s) => s.startsWith('./'));

test('no file of more than 1.5 MB is loaded by a script tag at startup', () => {
  assert.ok(scripts.length > 20, 'control: the page’s script tags were found');
  const heavy = scripts.map((s) => [s, new URL(s, app)]).filter(([, u]) => fs.existsSync(u) && fs.statSync(u).size > 1.5e6).map(([s]) => s);
  assert.deepEqual(heavy, []);
  assert.ok(!scripts.includes('./vendor/falsify.js'));
});

const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `markers: ${a}`); return page.slice(i, j); };
function loader() {
  const added = [], window = {};
  const document = { createElement: () => ({ remove() { this.removed = true; } }), head: { appendChild: (s) => { added.push(s); } } };
  const ctx = vm.createContext({ window, document, Promise });
  vm.runInContext(cut('let JUDGE=null;', 'function gradeAnswer('), ctx);
  return { window, added, load: () => vm.runInContext('loadJudge()', ctx) };
}

test('the fact-checker is fetched when it is first wanted, once, and not at all if it is already there', async () => {
  const l = loader();
  assert.equal(l.added.length, 0);
  const a = l.load(), b = l.load();
  assert.equal(l.added.length, 1); assert.equal(l.added[0].src, './vendor/falsify.js');
  l.window.Falsify = {}; l.added[0].onload();
  await a; await b; await l.load();
  assert.equal(l.added.length, 1);
});

test('a download that fails does not hold the answer up, and is tried again next time', async () => {
  const l = loader(), first = l.load();
  l.added[0].onerror(); await first;
  l.load();
  assert.equal(l.added.length, 2);
});

test('a researched answer waits for the fact-checker before it is graded', () => {
  const body = cut('async function research(q){', '/* ---- Ask:');
  assert.ok(body.indexOf('const judge=loadJudge();') >= 0);
  assert.ok(body.indexOf('await judge;') > body.indexOf('const judge=loadJudge();') && body.indexOf('await judge;') < body.indexOf('gradeAnswer(answer,facts)'));
});
