// page-names.test.mjs: the page's classic scripts share one set of names, so a second function of the same name silently replaces the first. That once took the file
// editor's Save (a download helper had its name), the "what the new device keeps" picker (a placeholder had it) and the mail links of a source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const at = (f) => new URL(`../${f}`, import.meta.url);
const read = (f) => fs.readFileSync(at(f), 'utf8');
const page = read('index.html');
/** each classic script the page runs: [file, source] (a module keeps its names to itself; vendor code is not ours) */
const scripts = page.split('\n<script').slice(1).flatMap((part) => {
  const tag = part.slice(0, part.indexOf('>')), body = part.slice(part.indexOf('>') + 1, part.indexOf('</script>'));
  if (tag.includes('type="module"')) return [];
  if (!tag.includes('src="')) return [['index.html', body]];
  const src = tag.slice(tag.indexOf('src="') + 5).split('"')[0];
  return src.startsWith('./') && !src.startsWith('./vendor/') && fs.existsSync(at(src.slice(2))) ? [[src.slice(2), read(src.slice(2))]] : [];
});
const declared = (source) => source.split('\n').flatMap((line) => {
  const rest = line.startsWith('async function ') ? line.slice(15) : line.startsWith('function ') ? line.slice(9) : null;
  return rest === null ? [] : [rest.slice(0, rest.indexOf('(')).trim()];
});

test('no two classic page scripts declare a function of the same name', () => {
  assert.ok(scripts.some(([f]) => f === 'index.html') && scripts.some(([f]) => f === 'scope-ui.js') && scripts.some(([f]) => f === 'fileedit.js'), 'the scripts were found');
  const where = new Map();
  for (const [file, source] of scripts) for (const name of declared(source)) where.set(name, [...(where.get(name) || []), file]);
  assert.deepEqual([...where].filter(([, files]) => files.length > 1), []);
});

test('Add a device opens the chooser, and a way that lives in Settings takes you there', () => {
  assert.ok(page.includes(`onclick="addDeviceSheet()">'+ic('plus')+' Add my device</button>`), 'the Devices page asks how, and does not drop you in Settings');
  assert.ok(page.includes(`"U.setsec='devices';U.sel='profile';render();showSignIn()"`), 'the sign-in code is shown where it is drawn');
  assert.ok(page.includes(`"U.setsec='backup';U.sel='profile';render()"`), 'and By file lands on the sealed file');
});

test('a source that is a mail, an event or a person opens', () => {
  const open = page.slice(page.indexOf('\nfunction openSrc(a){'), page.indexOf('\nfunction openSrc(a){') + 800);
  for (const kind of ["k==='mail'", "k==='cal'", "k==='ct'"]) assert.ok(open.includes(kind), kind);
});
