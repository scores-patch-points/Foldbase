// Stores read from what they publish, and where an app works said with its evidence. The samples have the shape of each store's own files; the words are ours.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as S from '../stores.mjs';

const reply = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k] ?? null }, json: async () => body, text: async () => body });

test('an Umbrel, a CasaOS and a Runtipi app are read from their own files, and all need a server', () => {
  const u = S.READ.umbrel.app('pics', 'manifestVersion: 1\nid: pics\nname: Pics # the name\nversion: "v4.0.1"\ntagline: \'Your photos: at home\'\ndescription: >-\n  name: not this\nwebsite: https://pics.example\nrepo: javascript:alert(1)\n');
  assert.deepEqual([u.name, u.line, u.version, u.site, u.source], ['Pics', 'Your photos: at home', 'v4.0.1', 'https://pics.example/', ''], 'only an https address is a link');
  const c = S.READ.casaos.app('Film', 'name: film\nservices:\n  film:\n    image: x\nx-casaos:\n  title:\n    de_DE: Kino\n    en_US: Film\n  tagline:\n    en_US: Films at home\n  icon: https://i.example/f.svg\n  version: "12"\n');
  assert.deepEqual([c.name, c.line, c.icon, c.version], ['Film', 'Films at home', 'https://i.example/f.svg', '12']);
  const r = S.READ.runtipi.app('tv', '{"name":"TV","short_desc":"Telly","available":false}'); assert.deepEqual([r.name, r.line, r.gone], ['TV', 'Telly', true]); assert.equal(S.READ.runtipi.app('bad', '{').name, 'bad');
  for (const a of [u, c, r]) assert.deepEqual(a.runs.map((x) => [x.place, x.sure]), [['server', true]]);
});

test('files say what they install on; an archive or a checksum says nothing', () => {
  assert.deepEqual(S.runsByFiles(['A.apk', 'A.dmg', 'A.exe', 'A.AppImage', 'A.zip', 'A.tar.gz', 'A.pkg.tar.zst', 'A.AppImage.zsync', 'A.exe.sha256']).map((r) => r.place), ['android', 'mac', 'windows', 'linux']);
  assert.deepEqual(S.runsByFiles(['src.zip', 'A.AppImage.zsync']), []);
});

test('what was checked stands over what an author says, and nothing known stays not known', () => {
  const said = S.runsByTopics(['pwa', 'android', 'react']); assert.deepEqual(said.map((r) => [r.place, r.sure]), [['browser', false], ['android', false]]);
  assert.deepEqual(S.joinRuns(said, S.runsByFiles(['a.apk'])).map((r) => [r.place, r.sure]), [['browser', false], ['android', true]]);
  assert.equal(S.worksHere(said, 'mac'), 'said'); assert.equal(S.worksHere(S.runsByFiles(['a.apk']), 'mac'), 'no'); assert.equal(S.worksHere(S.runsByFiles(['a.apk']), 'android'), 'yes');
  assert.equal(S.worksHere([], 'mac'), ''); assert.equal(S.worksHere(S.READ.umbrel.app('x', '').runs, 'iphone'), 'server');
});

test('a manifest link is one whatever its order and quotes; the word elsewhere is not', () => {
  for (const h of ['<link rel="manifest" href="/m.json">', "<link href=m.json rel=manifest>", '<LINK REL=\'manifest\' HREF="x">']) assert.ok(S.hasManifest(h), h);
  for (const h of ['<p>rel="manifest"</p>', '<link rel="stylesheet" href="manifest.css">', '']) assert.ok(!S.hasManifest(h), h);
});

test('this device is told by what it says it is, an iPad among them', () => {
  assert.equal(S.thisPlace({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 }), 'iphone'); assert.equal(S.thisPlace({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' }), 'mac');
  assert.equal(S.thisPlace({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), 'android'); assert.equal(S.thisPlace(), '');
});

test('a list is one call, asked once; a refusal says when to try again and is asked again', async () => {
  let n = 0, busy = true; const R = S.reader(async (u) => { n++; if (u.includes('/git/trees/')) return reply({ tree: [{ path: 'a/umbrel-app.yml' }, { path: 'a/docker-compose.yml' }, { path: 'x/y/umbrel-app.yml' }] }); return busy ? reply('', 403, { 'x-ratelimit-reset': '120' }) : reply({ items: [{ full_name: 'o/r', name: 'r', topics: ['pwa'], homepage: 'http://plain.example', html_url: 'https://github.com/o/r', license: { spdx_id: 'NOASSERTION' } }] }); }, { now: () => 0 });
  assert.deepEqual(await R.ids('umbrel'), ['a']); await R.ids('umbrel'); assert.equal(n, 1);
  await assert.rejects(R.search('web'), /Try again in 2 minutes/); busy = false; const [a] = await R.search('web'); assert.deepEqual([a.site, a.licence, a.runs[0].place], ['', '', 'browser']);
});

test('opening an app reads its release and its site; a site that will not be read changes nothing', async () => {
  const app = { store: 'web', repo: 'o/r', site: 'https://r.example/', runs: S.runsByTopics(['pwa']) }, rel = { tag_name: 'v2', assets: [{ name: 'r.apk', browser_download_url: 'https://github.com/r.apk', size: 9 }] };
  const yes = await S.reader(async (u) => u.startsWith('https://api') ? reply(rel) : reply('<link rel=manifest href=m>')).look(app); assert.deepEqual(yes.runs.map((r) => [r.place, r.sure]), [['browser', true], ['android', true]]); assert.equal(yes.version, 'v2');
  const shut = await S.reader(async (u) => { if (u.startsWith('https://api')) return reply(null, 404); throw new TypeError('Failed to fetch'); }).look(app); assert.deepEqual(shut.runs, app.runs); assert.deepEqual(shut.files, []);
});
