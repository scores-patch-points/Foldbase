// The way back from an earlier version must never be served from that version, under any name the host gives it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('a device held on a version still reaches the versions page, including as /versions', () => {
  const src = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const WAY_BACK = vm.runInNewContext(`${src.split('\n').find((l) => l.startsWith('const WAY_BACK')).split('   //')[0]}\nWAY_BACK`);
  for (const p of ['/versions', '/versions.html', '/versions.mjs', '/release.mjs', '/sw.js']) assert.ok(WAY_BACK.test(p), p);
  for (const p of ['/', '/index.html', '/engine.mjs']) assert.ok(!WAY_BACK.test(p), p);
});

// A video from another device, or a file of the space, is handed to the player by the worker, at the app's own address. What its bytes ARE is the other device's word, so that word must
// never be able to make the answer a page: a page at this address is the app.
const worker = (mime) => {
  const handlers = {}, bytes = new TextEncoder().encode('<script>take_everything()</script>'), asked = [];
  const client = { postMessage(message, [port]) { asked.push(message.id); port.postMessage({ bytes: bytes.slice().buffer, size: bytes.length, mime }); port.close(); } };
  const self = { location: { origin: 'https://app.test' }, clients: { get: async () => client }, addEventListener: (type, f) => { handlers[type] = f; } };
  vm.runInNewContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, URL, Response, Headers, MessageChannel, setTimeout, clearTimeout });
  const ask = async (destination, mode = 'no-cors', path = '/media/aaaaaaaa/film') => {
    let answer;
    handlers.fetch({ clientId: 'c1', request: { method: 'GET', url: `https://app.test${path}`, mode, destination, headers: new Headers({ range: 'bytes=0-' }) }, respondWith: (p) => { answer = p; } });
    const res = await answer;
    return { status: res.status, type: res.headers.get('content-type'), nosniff: res.headers.get('x-content-type-options'), csp: res.headers.get('content-security-policy'), body: await res.text() };
  };
  return { ask, asked };
};

test('a video is never opened as a page, whatever asks for it', async () => {
  for (const [destination, mode] of [['document', 'navigate'], ['iframe', 'navigate'], ['', 'navigate'], ['frame', 'navigate'], ['object', 'no-cors'], ['embed', 'no-cors'], ['script', 'no-cors'], ['worker', 'same-origin'], ['sharedworker', 'same-origin'], ['style', 'no-cors']]) {
    for (const path of ['/media/aaaaaaaa/film', `/media/00000000/${'ab'.repeat(32)}`]) {
      const w = worker('text/html'), r = await w.ask(destination, mode, path);
      assert.equal(r.status, 403, `${destination || 'no destination'}, ${mode}`);
      assert.ok(!r.body.includes('<script'), 'none of the other device\'s bytes are in the answer');
      assert.equal(w.asked.length, 0, 'the other device is not even asked');
    }
  }
});

test('the type the other device names is passed on only if it is a kind of sound or video', async () => {
  for (const mime of ['text/html', 'text/html; charset=utf-8', 'TEXT/HTML', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'video/x+xml', 'audio/foo+xml', 'text/javascript', 'text/css', 'application/pdf', 'video/mp4, text/html', 'audio/x-mpegurl', ' text/html']) {
    const r = await worker(mime).ask('video');
    assert.equal(r.status, 206, mime);
    assert.equal(r.type, 'application/octet-stream', mime);
  }
});

test('every answer says it is what it is labelled and may run nothing', async () => {
  for (const mime of ['video/mp4', 'text/html']) {
    const r = await worker(mime).ask('video');
    assert.equal(r.nosniff, 'nosniff');
    assert.ok(r.csp && r.csp.split(';').map((x) => x.trim()).includes('sandbox'), String(r.csp));
  }
});

test('what plays still plays: the usual kinds keep their type, for a video, a recording and a plain read of the bytes', async () => {
  for (const [mime, type] of [['video/mp4', 'video/mp4'], ['video/webm;codecs=vp8,opus', 'video/webm'], ['video/quicktime', 'video/quicktime'], ['video/x-matroska', 'video/x-matroska'], ['video/ogg', 'video/ogg'], ['audio/webm;codecs=opus', 'audio/webm'], ['audio/mpeg', 'audio/mpeg'], ['audio/mp4', 'audio/mp4'], ['audio/x-m4a', 'audio/x-m4a'], ['audio/wav', 'audio/wav'], ['', 'video/mp4']]) {
    for (const destination of ['video', 'audio', '']) {
      const r = await worker(mime).ask(destination);
      assert.equal(r.status, 206, `${mime} for ${destination}`);
      assert.equal(r.type, type, `${mime} for ${destination}`);
    }
  }
});
