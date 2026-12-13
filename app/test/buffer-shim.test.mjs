// buffer-shim.mjs carries mime.mjs in browsers: what Node's Buffer does with mail must read the same without it.
// Runs mime.mjs in a sandbox with no Buffer (shim installed) and compares against this process's real Buffer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parseMessage, buildMessage } from '../mime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const mimeSrc = fs.readFileSync(path.join(here, '..', 'mime.mjs'), 'utf8');
const shimSrc = fs.readFileSync(path.join(here, '..', 'buffer-shim.mjs'), 'utf8');

const deexport = (src) => src.replace(/^export\s+default\s+/m, '').replace(/^export\s+(?=function|const|let|var|class)/gm, '');
function browserMime() {
  const sandbox = { TextEncoder, TextDecoder, atob, btoa, URLSearchParams, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(deexport(shimSrc), sandbox, { filename: 'buffer-shim.mjs' });
  assert.equal(sandbox.Buffer.name, 'ShimBuffer', 'the sandbox really has no Node Buffer');
  return vm.runInContext(`${deexport(mimeSrc)};({ parseMessage, buildMessage })`, sandbox, { filename: 'mime.mjs' });
}

const norm = (m) => { const j = JSON.parse(JSON.stringify(m)); return { ...j, date: j.date ? '<date>' : '', attachments: (j.attachments || []).map((a) => ({ ...a, data: a.data ? `<${JSON.stringify(a.data).length} chars>` : null })) }; };

test('a built message reads back identically with and without Node Buffer', () => {
  const B = browserMime();
  const bytes = new Uint8Array(3000).map((_, i) => i % 251);
  const raw = buildMessage({ from: 'Ada <ada@example.org>', to: ['Bo <bo@example.org>'], subject: 'Grüße ✓ and a very long subject that will need encoded words to survive the trip', text: 'Hello\r\nkézako', messageId: 'm1@example.org', attachments: [{ name: 'n.bin', type: 'application/octet-stream', bytes }] });
  assert.deepEqual(norm(B.parseMessage(raw)), norm(parseMessage(raw)));
  assert.deepEqual(norm(B.parseMessage(raw, { keepFiles: 1 << 20 })), norm(parseMessage(raw, { keepFiles: 1 << 20 })));
});

test('quoted-printable, multipart and encoded words read the same either way', () => {
  const B = browserMime();
  const raw = ['From: =?utf-8?B?w4PCsMOpw6k=?= <a@example.org>', 'To: b@example.org', 'Subject: =?utf-8?Q?caf=C3=A9_=E2=82=AC?=', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="X"', '', '--X', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'caf=C3=A9 =E2=82=AC= and soft=\r\n line', '--X', 'Content-Type: text/html; charset=utf-8', '', '<p>hi</p>', '--X--', ''].join('\r\n');
  assert.deepEqual(norm(B.parseMessage(raw)), norm(parseMessage(raw)));
});
