// the canon bridge: where else a name appears in the canonical repositories' documents, found by the reader's own marks of each section (not by searching for letters), with the commit each repository was read at. Real temporary folders and
// the real reader; git is faked so that no repository is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { makeCanon, sectionsOf, canonRoute } from '../canon-bridge.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'canon-'));
const put = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const git = async (d) => 'sha-of-' + path.basename(d);
function repos() {
  const root = tmp(), a = path.join(root, 'Panini'), b = path.join(root, 'pharos');
  put(a, 'README.md', '# Panini\n\nThe reader follows Panini in every rule. Charles Babbage never saw it.\n\n## Roles\n\nThe karaka roles say who did what to whom, as Panini wrote them down.\n');
  put(a, 'docs/HOW.md', '# How we read\n\nThe history cites Ada Lovelace as an early reader of the engine.\n\n```\nThe fence follows Panini in code, which is not prose\n```\n');
  put(a, 'node_modules/x/README.md', '# Vendored\n\nThe vendored copy follows Panini in every rule, but this is not the repository\'s own document.\n');
  put(a, 'notes.txt', 'The text file follows Panini but is not markdown.');
  put(b, 'README.md', '# Pharos\n\nThe log keeps its history, and the history cites Ada Lovelace as an early reader.\n');
  return { root, a, b, env: { CANON_DIRS: [a, b].join(path.delimiter) } };
}

test('a markdown file is cut at its headings, what is in a code fence is left out, and a file with no heading is one section', () => {
  const s = sectionsOf('Intro line.\n\n# One\n\nFirst.\n\n```js\nconst x = 1;\n```\n\n## Two\n\nSecond.\n');
  assert.deepEqual(s.map((x) => x.heading), ['', 'One', 'Two']); assert.ok(!s.some((x) => x.text.includes('const x')), 'code is not prose'); assert.match(s[1].text, /First\./);
  assert.deepEqual(sectionsOf('').length, 0);
});

test('not set up is an answer, with what to set; a folder that is not a full path or not there is named, never read', async () => {
  const none = makeCanon({ env: {}, git });
  assert.deepEqual(await none.status(), { configured: false, built: false, needs: 'CANON_DIRS', repos: [] }); await assert.rejects(none.find('Panini'), (e) => e.code === 'NOT_SET_UP' && e.missing[0] === 'CANON_DIRS');
  const bad = makeCanon({ env: { CANON_DIRS: ['relative/dir', '/no/such/folder/anywhere'].join(path.delimiter) }, git }); const r = await bad.find('Panini');
  assert.deepEqual(r.repos.map((x) => [x.repo, x.error]), [['dir', 'the folder is not given as a full path'], ['anywhere', 'the folder is not there']]); assert.equal(r.hits.length, 0);
});

test('a name is found where the reader marks it, in each repository, with the commit that repository was read at, the file, the section and a sentence; the vendored folder, the text file and the code fence are not read', async () => {
  const t = repos(), c = makeCanon({ env: t.env, git }), r = await c.find('Panini');
  assert.ok(r.hits.length >= 1, JSON.stringify(r)); assert.ok(r.hits.every((h) => h.repo === 'Panini'), 'only where it is');
  const files = r.hits.map((h) => h.file); assert.ok(files.includes('README.md')); assert.ok(!files.some((f) => f.includes('node_modules') || f.endsWith('.txt')), files.join()); assert.ok(!files.includes(path.join('docs', 'HOW.md')), 'the code fence is not prose');
  const top = r.hits[0]; assert.equal(top.sha, 'sha-of-Panini'); assert.match(top.snippet, /Panini/); assert.ok(top.sections >= 1);
  const ada = await c.find('Ada Lovelace'); assert.deepEqual(ada.hits.map((h) => h.repo).sort(), ['Panini', 'pharos'], 'one name, two repositories'); assert.deepEqual(ada.repos.map((x) => x.sha).sort(), ['sha-of-Panini', 'sha-of-pharos']);
  const status = await c.status(); assert.equal(status.built, true); assert.ok(!JSON.stringify(status).includes(t.root), 'the page is told repository names and commits, not this computer\'s folders');
});

test('a name is looked up by the reader\'s normal form: the case does not matter, and a name that is only part of another is not it', async () => {
  const c = makeCanon({ env: repos().env, git });
  assert.deepEqual((await c.find('panini')).hits.map((h) => h.file).sort(), (await c.find('Panini')).hits.map((h) => h.file).sort(), 'one name whatever the case');
  assert.equal((await c.find('Pan')).hits.length, 0, 'part of a name is not the name'); assert.equal((await c.find('Nobody At All')).hits.length, 0);
  await assert.rejects(c.find('   '), (e) => e.code === 'EMPTY'); await assert.rejects(c.find('x'.repeat(201)), (e) => e.code === 'TOO_LONG');
});

test('over a real socket: /canon/state and /canon/find with the server\'s own writer, a wrong method refused, other addresses left alone', async () => {
  const say = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const c = makeCanon({ env: repos().env, git });
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await canonRoute(req, res, u, c, say))) say(res, 404, { error: 'not here' }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await (await fetch(base + '/canon/state')).json()).configured, true);
    const f = await (await fetch(base + '/canon/find?name=Ada%20Lovelace')).json(); assert.equal(f.hits.length, 2);
    assert.equal((await fetch(base + '/canon/find?name=')).status, 400); assert.equal((await fetch(base + '/canon/find?name=x', { method: 'POST' })).status, 405); assert.equal((await fetch(base + '/canon/other')).status, 404);
  } finally { srv.close(); }
  const off = http.createServer(async (req, res) => { await canonRoute(req, res, new URL(req.url, 'http://x'), makeCanon({ env: {}, git }), say); });
  await new Promise((r) => off.listen(0, '127.0.0.1', r)); try { const r = await fetch(`http://127.0.0.1:${off.address().port}/canon/find?name=x`); assert.equal(r.status, 501); assert.deepEqual((await r.json()).missing, ['CANON_DIRS']); } finally { off.close(); }
});
