// The Android shell, as far as it can be run without a phone: its Java that is not Android's (ShellTests.java), the script that hands the page its radio
// (web/config.js), and two whole apps' worth of sync through the real bridge and links, with TCP on this machine where Bluetooth would be.
//   node --test android/test/*.test.mjs          (needs a JDK: JAVA_HOME, or Android Studio's on a Mac)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { until, rows, addRow, addFile, cells, BASE, TIMES } from '../../app/test/air.mjs';
import { openSpace, parseJoin } from '../../app/engine.mjs';
import { nearbyHub, memoryBox } from '../../app/nearby.mjs';
import { siteList } from '../../tools/site-list.mjs';
import * as B from '../../app/vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), android = path.dirname(here);
const jdk = [process.env.JAVA_HOME, '/Applications/Android Studio.app/Contents/jbr/Contents/Home'].find((h) => h && fs.existsSync(path.join(h, 'bin', 'javac')))
  || (spawnSync('javac', ['-version']).status === 0 ? '' : null);
const skip = jdk === null && 'NOT RUN: no JDK. Set JAVA_HOME (Android Studio\'s is found by itself on a Mac)';
const tool = (name) => (jdk ? path.join(jdk, 'bin', name) : name);

let classes = null;
function compiled() {
  if (classes) return classes;
  classes = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-shell-'));
  const pure = ['Frames', 'Link', 'Bridge', 'Finder', 'Site', 'Web', 'FileList', 'Copies', 'Updater'].map((n) => path.join(android, 'src', 'app', 'foldbase', `${n}.java`));
  const tests = ['ShellTests', 'UpdateTests', 'FakePhone'].map((n) => path.join(here, 'app', 'foldbase', `${n}.java`));
  execFileSync(tool('javac'), ['-nowarn', '-encoding', 'utf-8', '-d', classes, ...pure, ...tests]);
  return classes;
}
test.after(() => { if (classes) fs.rmSync(classes, { recursive: true, force: true }); });

test('the Java: framing, links, the bridge to the page, whom to connect to, what is served, how it updates', { skip }, () => {
  const r = spawnSync(tool('java'), ['-Dfile.encoding=UTF-8', '-cp', compiled(), 'app.foldbase.ShellTests'], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 0, `\n${r.stdout}${r.stderr}`);
});

test('the page takes the radio only from the shell: a port that does not come with the page\'s own word is ignored', () => {
  const src = fs.readFileSync(path.join(android, 'web', 'config.js'), 'utf8');
  let listener = null;
  const win = { addEventListener: (kind, f) => { assert.equal(kind, 'message'); listener = f; } };
  new Function('window', src)(win);
  assert.deepEqual(win.EODB_ROUTES, ['nearby:']);
  const got = [];
  listener({ data: undefined, ports: ['early'] });
  win.EODB_SHELL.onRadio((p) => got.push(p));
  win.__radioWord = 'foldbase-radio-1234';
  listener({ data: 'foldbase-radio', ports: ['a frame\'s'] });
  listener({ data: 'foldbase-radio-9999', ports: ['a guess'] });
  listener({ data: 'foldbase-radio-1234', ports: [] });
  assert.deepEqual(got, []);
  listener({ data: 'foldbase-radio-1234', ports: ['the shell\'s'] });
  assert.deepEqual(got, ['the shell\'s']);
});

test('the Browser\'s port is taken only by its own word, and what is said before it is there is not lost', () => {
  const src = fs.readFileSync(path.join(android, 'web', 'config.js'), 'utf8');
  let listener = null;
  const win = { addEventListener: (kind, f) => { listener = f; } };
  new Function('window', src)(win);
  const heard = [], sent = [], port = { postMessage: (t) => sent.push(JSON.parse(t)) };
  win.EODB_SHELL.browser.listen((o) => heard.push(o));
  win.EODB_SHELL.browser.send({ c: 'open', id: 't1' });
  win.__browserWord = 'foldbase-browser-12';
  listener({ data: 'foldbase-browser-99', ports: [port] });
  assert.deepEqual(sent, []);
  listener({ data: 'foldbase-browser-12', ports: [port] });
  assert.deepEqual(sent, [{ c: 'open', id: 't1' }]);
  port.onmessage({ data: '{"t":"closed","id":"t1"}' });
  port.onmessage({ data: 'not ours' });
  assert.deepEqual(heard, [{ t: 'closed', id: 't1' }]);
});

test('what the site publishes and what the shell asks of the page fit the shell', () => {
  const main = fs.readFileSync(path.join(android, 'src', 'app', 'foldbase', 'MainActivity.java'), 'utf8'), page = fs.readFileSync(path.join(android, '..', 'app', 'index.html'), 'utf8');
  assert.ok(main.includes('window.EODB_OPENED===true') && page.includes('window.EODB_OPENED=true') && main.includes("EODB_OPENED==='asks'") && page.includes("window.EODB_OPENED='asks'"), 'the page says that it opened, by the name the shell asks for');
  assert.ok(main.includes('EODB_QUIET()') && page.includes('window.EODB_QUIET='), 'and whether starting over would lose anything');
  assert.ok(/EODB_QUIET=[^;]*;\s*return !!window\.EODB_OPENED&&dispatchEvent\(new Event\('beforeunload',\{cancelable:true\}\)\)/.test(page), 'whatever would hold a browser back holds this back');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-list-'));
  try {
    for (const [p, text] of [['index.html', 'x'], ['test/a.mjs', 'x'], ['about.html', 'x'], ['vendor/editors/docs.js', 'x'], ['version.json', '{}'], ['.assetsignore', 'x'], ['files.txt', 'an old one']]) {
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), text);
    }
    const x = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881';
    assert.equal(siteList(dir, { sha: 'a'.repeat(40), n: 7, at: '2026-12-25' }), `foldbase-files 1
commit ${'a'.repeat(40)} 7 2026-12-25
site ${x} 1 .assetsignore
site ${x} 1 about.html
app ${x} 1 index.html
site ${x} 1 test/a.mjs
large ${x} 1 vendor/editors/docs.js
app 44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a 2 version.json
end 6
`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// one frame per message on the fake phone's stdin and stdout (the shape app/tcp.mjs uses)
function fakePhone(args) {
  const child = spawn(tool('java'), ['-Dfile.encoding=UTF-8', '-cp', compiled(), 'app.foldbase.FakePhone', ...args]);
  const phone = { child, log: '', hub: nearbyHub({ boxFor: () => box, times: { ...TIMES, quietMs: 1000 } }) };
  const box = memoryBox();
  let buf = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) { const n = buf.readUInt32BE(0); phone.hub.heard(buf.toString('utf8', 4, 4 + n)); buf = buf.subarray(4 + n); }
  });
  child.stderr.on('data', (d) => { phone.log += d; });
  child.stdin.on('error', () => {});
  phone.hub.attach((m) => { const b = Buffer.from(m, 'utf8'), h = Buffer.alloc(4); h.writeUInt32BE(b.length); child.stdin.write(Buffer.concat([h, b])); });
  return phone;
}
const open = (phone, store, extra = {}) => openSpace({ holdEverything: true, name: 'eodb', ...store, cells, autosync: false, live: (key, earlier) => phone.hub.live('eodb', key, earlier), ...extra });
const store = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });

test('two apps sync through the real shell code: join, rows both ways, a 1.2 MB file, and the link ending', { skip, timeout: 120_000 }, async (t) => {
  const children = [], spaces = [];
  t.after(() => { for (const s of spaces) s.close(); for (const c of children) c.kill(); });

  const a = fakePhone(['listen']); children.push(a.child);
  const A = await open(a, store()); spaces.push(A);
  a.hub.onPeer(() => { A.syncOnce(); });
  for (const [op, body] of BASE) A.append(op, body);
  const big = 'x'.repeat(1_200_000), hash = addFile(A, big, 'big.txt');
  const link = await A.share({ routes: ['nearby:'] }); await A.settle();
  await until(() => /PORT \d+/.test(a.log), 'the first phone to listen', 30_000);

  const b = fakePhone(['dial', /PORT (\d+)/.exec(a.log)[1]]); children.push(b.child);
  assert.equal(await b.hub.whenReady('eodb', parseJoin(link).key, { timeoutMs: 60_000 }), true, `never ready\n${a.log}${b.log}`);
  const G = await open(b, store(), { join: link }); spaces.push(G);
  b.hub.onPeer(() => { G.syncOnce(); });
  for (let i = 0; i < 2; i++) { await G.syncOnce(); await A.syncOnce(); }
  assert.deepEqual(rows(G), ['start']);
  assert.equal(G.blobs.get(hash).bytes.length, big.length, 'the file arrived whole');

  addRow(G, 'r2', 'from the second phone'); await G.settle(); await G.syncOnce(); await A.syncOnce();
  assert.deepEqual(rows(A), ['from the second phone', 'start']);
  assert.equal(A.report().share.routesUp, 1);

  b.child.kill();
  await until(() => a.hub.status().phones === 0, 'the first phone to notice');
  addRow(A, 'r3', 'with nobody there'); await A.settle(); await A.syncOnce();
  assert.equal(A.report().share.routesUp, 0);
  assert.ok(A.report().share.pending > 0);
});
