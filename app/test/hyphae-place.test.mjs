// hyphae-place.js: a sealed drive's files listed and shown inside Foldbase's Files; and that the drive answers Foldbase's page and no other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { backup, appWindow } from '../../tools/seal-drive.mjs';

const opts = { iterations: 1000 }, PASS = 'a long passphrase';
test('folders are walked and files are shown inside Foldbase; only this computer\'s own pages are answered', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'place-')), src = path.join(d, 'src'), out = path.join(d, 'out'); fs.mkdirSync(path.join(src, 'Scripts'), { recursive: true });
  fs.writeFileSync(path.join(src, 'notes.txt'), 'hello <b>there</b>'); fs.writeFileSync(path.join(src, 'Scripts/draft'), 'no ending'); fs.writeFileSync(path.join(src, 'raw.bin'), Buffer.from([1, 0, 2])); fs.writeFileSync(path.join(src, 'pic.png'), Buffer.from([137, 80]));
  await backup(src, out, PASS, opts); const w = await appWindow(out, { ...opts, home: path.join(d, 'home'), window() {}, mounting: async () => { throw new Error('no disk in this test'); } });
  try {
    await fetch(`${w.url}api/unlock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: PASS }) });
    const from = { origin: 'http://127.0.0.1:8894' }, r = await fetch(`${w.url}file?file=pic.png&when=now`, { headers: from });
    assert.equal(r.headers.get('access-control-allow-origin'), from.origin); assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-site');
    assert.equal((await fetch(`${w.url}api/list?when=now`, { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(`${w.url}api/open`, { method: 'OPTIONS', headers: from })).status, 204);
    const page = { window: { foldbaseHost: { sealed: { url: w.url, name: 'My drive' } } }, fetch: (u, o = {}) => fetch(u, { ...o, headers: { ...o.headers, ...from } }), URLSearchParams, TextDecoder, Uint8Array, console,
      ic: () => '', esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), render() {} };
    vm.createContext(page); vm.runInContext(`${fs.readFileSync(new URL('../hyphae-place.js', import.meta.url), 'utf8')}\nglobalThis.P = { HYP, hypFilesHtml, hypLoad, hypGo, hypShow };`, page); const { HYP, hypFilesHtml, hypLoad, hypGo, hypShow } = page.P;
    HYP.key = HYP.dir; await hypLoad(); assert.match(hypFilesHtml(), /Scripts[\s\S]*notes\.txt[\s\S]*pic\.png/);
    await hypShow('notes.txt', 18); assert.match(hypFilesHtml(), /<pre class="hyptext">hello &lt;b>there&lt;\/b><\/pre>/);
    await hypShow('raw.bin', 3); assert.match(hypFilesHtml(), /cannot show this kind/);
    await hypShow('pic.png', 2); assert.match(hypFilesHtml(), /<img class="hypmedia"[^>]*file\?file=pic\.png/);
    hypGo('Scripts'); await hypLoad(); await hypShow('draft', 9); assert.match(hypFilesHtml(), /no ending/);
  } finally { await w.close(); fs.rmSync(d, { recursive: true, force: true }); }
});
