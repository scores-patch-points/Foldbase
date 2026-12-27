// ai-journal.mjs: the record of what every AI was shown. One row for each question, kept BEFORE the answer is given; if the row cannot be kept there is no answer.
// A row says when, which assistant, by which door, with which tool, and how many things of which kind went out plain, sealed or not at all. Never the
// text, a stand-in, or a name from the space.
// In a folder (connect/keeper.mjs) it is a file of sealed lines, each tied to the one before. How far it goes is kept in the space's own sealed store, so a
// line changed, taken out, moved or cut off the end shows. In the app it is an `acct-ai+` entry in the person's own account log.
// What it cannot show: a change made by a program that holds this space's key. That program could write a whole new record.
import { hmac } from '../vendor/pharos/vendor/noble-pq/hashes/hmac.js';
import { sha256 } from '../vendor/pharos/vendor/noble-pq/hashes/sha2.js';

const te = new TextEncoder(), td = new TextDecoder();
const b64 = (b) => btoa(String.fromCharCode(...b)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hashOf = (line) => [...sha256(te.encode(line))].map((x) => x.toString(16).padStart(2, '0')).join('');
const word = (v, max = 80) => [...String(v ?? '')].filter((c) => c >= ' ').join('').slice(0, max);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** the only things a row can hold */
export const aiRow = ({ at = Date.now(), agent, lease, door, tool, mode, released, standIn, redacted, withheld, refused, kinds = {}, id } = {}) => ({
  ...(id ? { id: word(id, 40) } : {}), at: count(at), agent: word(agent), lease: word(lease), door: word(door, 20), tool: word(tool, 40), mode: word(mode, 10),
  released: count(released), sealed: count(standIn) + count(redacted), withheld: count(withheld), refused: word(refused, 20),
  kinds: Object.fromEntries(Object.entries(kinds).filter(([k]) => k.length <= 16 && [...k].every((c) => c >= 'a' && c <= 'z')).map(([k, n]) => [k, count(n)])),
});

export function makeJournal({ secret, read, append, head, keepHead }) {
  let key = null, at = null, queue = Promise.resolve();
  const aes = async () => (key ||= await globalThis.crypto.subtle.importKey('raw', hmac(sha256, secret, te.encode('foldbase-ai-journal/1')), 'AES-GCM', false, ['encrypt', 'decrypt']));
  const aad = (n, prev) => te.encode(`${n}:${prev}`);
  /** every row, and whether the record is whole: { rows, problem }. `problem` is '' when nothing was changed. */
  async function check() {
    const lines = (await read()).split('\n').filter(Boolean), rows = [], k = await aes(), kept = JSON.parse((await head()) || '{"n":0,"hash":""}');
    let prev = '', problem = '';
    for (const [i, line] of lines.entries()) {
      try { const b = unb64(line), row = JSON.parse(td.decode(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: aad(i + 1, prev) }, k, b.subarray(12)))); rows.push(row); }
      catch { problem = `row ${i + 1} was changed, moved or follows one that was`; break; }
      prev = hashOf(line);
      if (i + 1 === kept.n && prev !== kept.hash) { problem = `row ${i + 1} is not the row that was kept`; break; }
    }
    if (!problem && rows.length < kept.n) problem = `${kept.n - rows.length} rows are missing from the end`;
    return { rows, problem, end: { n: rows.length, hash: prev } };
  }
  const add = async (given) => {
    if (at && (await head()) !== JSON.stringify(at)) at = null;   // another process of this person's wrote since
    if (!at) { const c = await check(); if (c.problem) throw new Error(`the AI record is damaged: ${c.problem}`); at = c.end; }
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)), n = at.n + 1;
    const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(n, at.hash) }, await aes(), te.encode(JSON.stringify(aiRow(given)))));
    const both = new Uint8Array(12 + ct.length); both.set(iv); both.set(ct, 12);
    const line = b64(both); await append(`${line}\n`); at = { n, hash: hashOf(line) }; await keepHead(JSON.stringify(at));
  };
  return { check: () => (queue = queue.then(check, check)), write: (row) => { const done = queue.then(() => add(row)); queue = done.catch(() => { at = null; }); return done; } };
}

/** the rows asked for */
export const pick = (rows, { assistant, since, until } = {}) => rows.filter((r) => (!assistant || r.agent.toLowerCase() === String(assistant).toLowerCase()) && (since === undefined || r.at >= since) && (until === undefined || r.at < until));
/** the rows in the account's own log (app) */
export const fromLog = (entries) => (entries || []).filter((e) => e && e.op === 'acct-ai+').map((e) => aiRow({ ...e.body, standIn: e.body.sealed })).sort((a, b) => a.at - b.at);
