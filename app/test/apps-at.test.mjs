// apps-at: the addresses a person's own apps have on their phone (app/apps-at/), and who may be around the page there (app/appdoor/door.js)
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm'; import { execFileSync } from 'node:child_process';
const AT = new URL('../apps-at/', import.meta.url).pathname, sh = (f, P) => execFileSync('sh', [AT + f], { env: { ...process.env, APPS_PREFIX: P }, stdio: 'pipe' }).toString();

test('the installer adds its two sites once, and undoing leaves the Caddyfile as it was', { skip: process.platform === 'win32' }, () => {
  const P = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-at-')), f = path.join(P, 'etc/caddy/Caddyfile'), was = '{\n\tadmin off\n}\n\nmatrix.foldbase.org {\n\trespond hi\n}\n'; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, was);
  try {
    sh('install.sh', P); const one = fs.readFileSync(f, 'utf8'); sh('install.sh', P); assert.equal(fs.readFileSync(f, 'utf8'), one, 'run again, the same');
    assert.match(one, /^\{\n# BEGIN foldbase-apps\n\ton_demand_tls/); assert.match(one, /\n\*\.apps\.foldbase\.org \{/); assert.ok(one.includes(String.raw`{0,40})\.apps\.foldbase\.org$`), 'only names right under it'); assert.ok(!/@[A-Z_]+@/.test(one), 'nothing left unfilled');
    assert.ok(!/\blog\b/.test(one.slice(one.indexOf('*.apps'))), 'who asks is not logged'); sh('uninstall.sh', P); assert.equal(fs.readFileSync(f, 'utf8'), was);
    fs.writeFileSync(f, '{\n\ton_demand_tls {\n\t}\n}\n'); assert.throws(() => sh('install.sh', P)); assert.equal(fs.readFileSync(f, 'utf8'), '{\n\ton_demand_tls {\n\t}\n}\n', 'somebody else\u2019s settings are left alone');
  } finally { fs.rmSync(P, { recursive: true, force: true }); }
});

test('the page at an app\u2019s address takes its line from Foldbase alone: the site, the Android app, or this computer\u2019s own copy', async () => {
  const code = fs.readFileSync(new URL('../appdoor/door.js', import.meta.url), 'utf8');
  const shown = async (host, origin) => {
    const on = [], frames = [], parent = { postMessage() {} }, location = { hostname: host.split(':')[0], port: host.split(':')[1] || '', origin: 'https://' + host };
    const w = { parent, location, URL, String, setTimeout, addEventListener: (k, f) => k === 'message' && on.push(f), navigator: { serviceWorker: { addEventListener() {}, register: async () => ({ update: async () => {} }), ready: Promise.resolve() } }, document: { createElement: () => ({ focus() {} }), body: { append: (x) => frames.push(x) }, addEventListener() {} } }; w.window = w;
    vm.runInNewContext(code, w); for (const f of on) f({ source: parent, origin, data: { foldbase: 'door', name: 'A', path: '/' }, ports: [{ postMessage() {} }] }); return frames.length === 1;
  };
  for (const o of ['https://foldbase.org', 'https://www.foldbase.org', 'https://appassets.androidplatform.net']) assert.equal(await shown('wallos.apps.foldbase.org', o), true, o);
  for (const o of ['https://foldbase.org.evil.example', 'http://foldbase.org', 'https://other.apps.foldbase.org', 'http://localhost:8787', 'null']) assert.equal(await shown('wallos.apps.foldbase.org', o), false, o);
  assert.equal(await shown('wallos.localhost:8787', 'http://localhost:8787'), true); assert.equal(await shown('wallos.localhost:8787', 'https://foldbase.org'), false); assert.equal(await shown('wallos.localhost:8787', 'http://localhost:9999'), false);
});
