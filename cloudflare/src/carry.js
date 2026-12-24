// The common carry on D1: the same rules as app/carry-store.mjs (whole cells, short hours, a hard cap, oldest first, nothing by name, no sender kept). No column says who sent a row or when it came.
import { CAP, hourAt, readPost, reply, askedAfter, askedCount, makeShare } from '../../app/carry-store.mjs';
import * as Work from '../../app/relay-work.mjs';
import { sha256 } from '../../app/vendor/pharos/core.mjs';

export const CARRY_SCHEMA = 'CREATE TABLE IF NOT EXISTS carry (seq INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE, exp INTEGER NOT NULL, value BLOB NOT NULL)';
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');

const share = makeShare();   // in this isolate's memory only: a flooder spread over isolates is counted short

export async function carry(request, env, url, CORS) {
  const say = (status, body) => new Response(body, { status, headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  if (env.CARRY !== '1') return say(404, 'not found');   // off unless asked for: a post writes several rows, and the free plan's rows written in a day are what everybody's syncing stands on
  if (request.method !== 'GET' && request.method !== 'POST') return say(405, 'method not allowed');
  const now = Date.now(), h = hourAt(now);
  await env.DB.prepare(CARRY_SCHEMA).run();
  if (request.method === 'GET') {
    const n = askedCount(url);
    const head = (await env.DB.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM carry').first()).n;
    const after = askedAfter(url) > head ? 0 : askedAfter(url);
    const { results } = await env.DB.prepare('SELECT seq, value FROM carry WHERE seq > ? AND exp > ? ORDER BY seq LIMIT ?').bind(after, h, n).all();
    return say(200, reply(results.map((r) => ({ seq: r.seq, record: new Uint8Array(r.value) })), { after, head, n, now }));
  }
  const body = new Uint8Array(await request.arrayBuffer()), recs = readPost(body, now);
  if (!recs) return say(400, 'not whole cells with a time this place keeps');
  if (env.WORK === '1') {
    const bits = Work.settings(Work.fromVars(env)).unitBits, name = hex(sha256(body));
    if (bits && !Work.paysFor(url.searchParams.get('w'), { box: 'carry', name, size: body.length, bits, now })) return say(428, Work.ask(bits, now));
  }
  if (!share(request.headers.get('cf-connecting-ip') || '', recs.length)) return say(429, 'this address has posted its share for now');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM carry WHERE exp <= ?').bind(h),
    ...recs.map((r) => env.DB.prepare('INSERT OR IGNORE INTO carry (hash, exp, value) VALUES (?, ?, ?)').bind(r.hash, r.exp, r.record)),
    env.DB.prepare('DELETE FROM carry WHERE seq <= (SELECT COALESCE(MAX(seq), 0) FROM carry) - ?').bind(CAP),
  ]);
  return say(200, 'ok');
}
