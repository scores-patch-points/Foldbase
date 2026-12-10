#!/usr/bin/env node
// What a space's data looks like in a mailbox, and what each way of keeping it costs.
//   node tools/mail-format-bench.mjs sample    the exact messages, for each provider
//   node tools/mail-format-bench.mjs bench     bytes on the wire and CPU time per format, then throughput through the carrier against the stand-ins with a round trip added
// The stand-ins are in app/test/mail-standins.mjs. The throughput numbers MODEL the wait for a mailbox's round trip (a stand-in on this machine plus the latency given);
// they are not Gmail's, Microsoft's or Fastmail's real speed. Sizes and CPU time are measured.
import { shardMessage, readShard, textPart, subjectOf, b64, unb64, b64url, unb64url, sha, MARK, NOTE } from '../app/mailstore.mjs';
import { gmailCarrier } from '../app/gmail.mjs';
import { outlookCarrier } from '../app/outlook.mjs';
import { jmapCarrier } from '../app/jmap.mjs';
import * as S from '../app/test/mail-standins.mjs';

const MiB = 1024 * 1024, random = (n) => { const out = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536))); return out; };
async function shardOf(bytes, name = 'w1/000001-3-abcd1234.seg', index = 0, count = 3) { return { name, index, count, total: bytes.length * count, whole: 'f'.repeat(64), part: await sha(bytes), bytes }; }
const clip = (s, n = 3) => { const lines = s.split('\n'); return lines.length > n + 3 ? [...lines.slice(0, n), `... (${lines.length - n - 1} more lines of the same, 76 characters each)`, lines.at(-1)].join('\n') : s; };

async function sample() {
  const bytes = random(150), sh = await shardOf(bytes);
  console.log('=== Gmail (inserted into the label) and Fastmail (imported into the folder): the message, exactly as stored ===\n');
  console.log(shardMessage(sh).replaceAll('\r\n', '\n').split('\n').map((l) => l).join('\n').replace(/(\n[A-Za-z0-9+/=]{76}){2,}/g, (m) => `${m.split('\n').slice(0, 3).join('\n')}\n...`));   // regex-ok: trimming base64 lines in a printed sample
  console.log('\n=== Microsoft 365 / Outlook: the message Graph is asked to create (a draft in the folder) ===\n');
  console.log(JSON.stringify({ subject: subjectOf(sh), isRead: true, body: { contentType: 'text', content: textPart(sh) }, attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: 'locked.bin', contentType: 'application/octet-stream', contentBytes: b64(bytes).slice(0, 60) + '...' }] }, null, 2));
  console.log('\n=== What a listing reads (the preview of the body, which is why the marker is the first line) ===\n');
  console.log(`${MARK}${sh.name} 0/3 ${NOTE.slice(0, 60)}...`);
}

// the same shard kept as armored text in the body, with no attachment (the alternative to compare)
function armorMessage(s) {
  const edge = 'x', lines = b64(s.bytes).match(/.{1,76}/g);   // regex-ok: wrapping base64
  return ['From: Foldbase <foldbase@foldbase.invalid>', `Subject: ${subjectOf(s)}`, `X-Foldbase: 1 ${s.name} ${s.index}/${s.count} ${s.total} ${s.whole} ${s.part}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=us-ascii', '', `${MARK}${s.name} ${s.index}/${s.count}`, ...NOTE.split('\n'), '', '-----BEGIN FOLDBASE LOCKED DATA-----', ...lines, '-----END FOLDBASE LOCKED DATA-----', ''].join('\r\n') + edge.slice(0, 0);
}
async function readArmor(raw) {
  const a = raw.indexOf('-----BEGIN FOLDBASE LOCKED DATA-----\r\n') + 38, z = raw.indexOf('\r\n-----END', a);
  return unb64(raw.slice(a, z).replaceAll('\r\n', ''));
}
const time = async (n, f) => { await f(); const t = performance.now(); for (let i = 0; i < n; i++) await f(); return (performance.now() - t) / n; };

async function bench() {
  console.log('SIZES AND CPU PER SHARD (measured). "wire" is what crosses the network for that call; ratio is wire / the shard\'s own bytes.\n');
  const rows = [];
  for (const size of [1 * MiB, 3 * MiB]) {
    const bytes = random(size), sh = await shardOf(bytes), mime = shardMessage(sh), up = JSON.stringify({ raw: b64url(mime), labelIds: ['Label_1'] }), armor = armorMessage(sh);
    const graphBody = JSON.stringify({ subject: subjectOf(sh), isRead: true, body: { contentType: 'text', content: textPart(sh) }, attachments: [{ name: 'locked.bin', contentBytes: b64(bytes) }] });
    const n = size > MiB ? 6 : 12, ratio = (x) => (x / size).toFixed(2);
    rows.push([`${size / MiB} MiB`, 'Gmail insert (today: raw MIME in JSON, base64 twice)', up.length, ratio(up.length), (await time(n, async () => JSON.stringify({ raw: b64url(shardMessage(sh)) }))).toFixed(1), (await time(n, async () => readShard(unb64url(JSON.parse(JSON.stringify({ raw: b64url(mime) })).raw)))).toFixed(1)]);
    rows.push([`${size / MiB} MiB`, 'Gmail insert, MIME sent as media (modelled, not built)', mime.length, ratio(mime.length), '-', '-']);
    rows.push([`${size / MiB} MiB`, 'Gmail read via attachments.get (modelled; one more call)', Math.ceil(size * 4 / 3), ratio(size * 4 / 3), '-', '-']);
    rows.push([`${size / MiB} MiB`, 'Microsoft Graph create (JSON, attachment base64)', graphBody.length, ratio(graphBody.length), (await time(n, async () => JSON.stringify({ a: b64(bytes) }))).toFixed(1), (await time(n, async () => unb64(JSON.parse(JSON.stringify({ a: b64(bytes) })).a))).toFixed(1)]);
    rows.push([`${size / MiB} MiB`, 'Fastmail blob upload (raw MIME, base64 once)', mime.length, ratio(mime.length), (await time(n, async () => shardMessage(sh))).toFixed(1), (await time(n, async () => readShard(mime))).toFixed(1)]);
    rows.push([`${size / MiB} MiB`, 'ciphertext as armored TEXT in the body (alternative)', armor.length, ratio(armor.length), (await time(n, async () => armorMessage(sh))).toFixed(1), (await time(n, async () => readArmor(armor))).toFixed(1)]);
  }
  console.table(rows.map(([s, w, b, r, e, d]) => ({ shard: s, path: w, 'bytes on the wire': b, ratio: r, 'build ms': e, 'parse ms': d })));
  console.log('\nTHROUGHPUT THROUGH THE CARRIER: 24 MiB written, then read back, against each provider\'s stand-in, with 120 ms added to every call (a model of a mailbox\'s round trip).\n');
  const out = [];
  for (const [name, make, f] of [['Gmail', (api, o) => gmailCarrier('1-a.apps.googleusercontent.com', { token: () => 'ok', api, fresh: 0, ...o }), S.gmail], ['Microsoft 365', (api, o) => outlookCarrier('11111111-2222-3333-4444-555555555555', { token: () => 'ok', api: `${api}/v1.0`, fresh: 0, ...o }), S.graph], ['Fastmail', (api, o) => jmapCarrier('api.fastmail.com', { token: () => 'ok', base: api, fresh: 0, ...o }), S.jmap]]) {
    for (const concurrency of [1, 4, 8]) {
      const g = f(), api = await new Promise((r) => g.server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${g.server.address().port}`))); g.latency.ms = 120;
      const c = make(api, { concurrency }), data = random(24 * MiB), t0 = performance.now();
      await c.putNew('w1/000001-1-abcd1234.seg', data); const t1 = performance.now(), back = await c.get('w1/000001-1-abcd1234.seg'), t2 = performance.now();
      if (back.length !== data.length) throw new Error('read back the wrong size');
      out.push({ provider: name, 'shards at once': concurrency, 'messages': g.messages.length, 'write s': ((t1 - t0) / 1000).toFixed(2), 'write MB/s': (24 / ((t1 - t0) / 1000)).toFixed(1), 'read s': ((t2 - t1) / 1000).toFixed(2), 'read MB/s': (24 / ((t2 - t1) / 1000)).toFixed(1) });
      g.server.closeAllConnections(); g.server.close();
    }
  }
  console.table(out);
}
const [cmd] = process.argv.slice(2);
if (cmd === 'sample') await sample(); else if (cmd === 'bench') await bench(); else { console.error('usage: node tools/mail-format-bench.mjs sample | bench'); process.exit(2); }
