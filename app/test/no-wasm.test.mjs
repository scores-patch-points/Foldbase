// A web view with no WebAssembly (GrapheneOS with its WebView JIT off) still has the sealed line: libcurl as plain JavaScript, made from the same wasm file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const pipe = new URL('../vendor/pipe/', import.meta.url);
globalThis.window ??= {}; globalThis.location ??= { protocol: 'https:', hostname: 'foldbase.example' };   // what pipe-address.js reads
const { OFFLINE, RELAY_DOWN, whyNot } = await import('../sealed-net.mjs');

test('the plain JavaScript copy was made from the wasm file that is here', () => {
  const head = fs.readFileSync(new URL('libcurl.asm.mjs', pipe), 'utf8').slice(0, 600);
  assert.ok(head.includes(createHash('sha256').update(fs.readFileSync(new URL('libcurl.wasm', pipe))).digest('hex')), 'run tools/wasm2js-pipe.mjs again');
});

test('with no WebAssembly at all, the library loads and answers', () => {
  const code = `delete globalThis.WebAssembly; await import(${JSON.stringify(new URL('no-wasm.mjs', pipe).href)});
    const { default: build } = await import(${JSON.stringify(new URL('libcurl.asm.mjs', pipe).href)});
    const any = new Proxy({}, { get: () => () => 0 }); const x = build({ env: any, wasi_snapshot_preview1: any });
    const { instance } = await WebAssembly.instantiate(null, { env: any, wasi_snapshot_preview1: any });
    console.log(typeof x.init_curl, instance.exports.memory.buffer.byteLength > 0, x.malloc(16) > 0);`;
  // --jitless is how Node too runs with no WebAssembly
  assert.equal(execFileSync(process.execPath, ['--jitless', '--input-type=module', '-e', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'function true true');
});

test('a failed load says whose failure it was', async () => {
  assert.equal(await whyNot('wss://relay.example/pipe/', { online: false }), OFFLINE);
  assert.equal(await whyNot('wss://relay.example/pipe/', { online: true, fetch: async () => { throw new TypeError('no'); } }), RELAY_DOWN);
  const asked = [];
  assert.equal(await whyNot('wss://relay.example/pipe/', { online: true, fetch: async (u) => { asked.push(u.href); } }), null);
  assert.deepEqual(asked, ['https://relay.example/pipe/health']);
});
