// job-book.mjs: what a device remembers of work it was asked to do, so that a lost answer can be told from a lost job and no job runs twice.
//
// Every job says when it ends (`until`). It is written down before it runs, and its answer is kept, until the asker lets it go or the job ends. After that the device says "not-known", which never means "not run"; and it
// refuses every job that ended no later than the last one it forgot, so nothing forgotten can run again, whatever the clock does.
// What it cannot do: if the journal itself is lost, so is the memory.
// `journal` is { get, put, del, keys }: pass-disk.mjs in a folder of its own. What the device answers travels as any message does, sealed and signed (pass.mjs sealTo).
import { sha256 } from '../vendor/pharos/core.mjs';

const te = new TextEncoder(), td = new TextDecoder(), hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const DAY = 86_400_000, ID = /^[0-9a-f]{16,64}$/;   // regex-ok: a job's number

/** typed gaps: `keepBytes` (answers in all) and `longest` (the furthest end taken) are hand-set */
export function jobBook({ journal, now = Date.now, keepBytes = 256 * 1024 * 1024, longest = 7 * DAY } = {}) {
  const run = hex(globalThis.crypto.getRandomValues(new Uint8Array(8)));   // this start of the program
  let line = Promise.resolve();
  const own = (f) => { const r = line.then(f); line = r.catch(() => {}); return r; };
  const inTurn = (f) => (...a) => (journal.inTurn ? journal.inTurn(() => f(...a)) : own(() => f(...a)));
  const key = (id) => { if (!ID.test(id || '')) throw new Error('not a job number'); return `job-${id}`; };
  const read = async (k) => { const b = await journal.get(k); return b ? JSON.parse(td.decode(b)) : null; }, write = (k, v) => journal.put(k, te.encode(JSON.stringify(v)));
  const floor = async () => (await read('forgotten'))?.until || 0;
  const all = async () => { const out = []; for (const k of await journal.keys()) if (k.startsWith('job-')) out.push([k.slice(4), await read(k)]); return out; };
  const said = (r) => (!r ? { state: 'not-known' } : r.state === 'finished' ? { state: 'finished', sha: r.sha, size: r.size, kept: r.kept } : { state: r.state === 'started' && r.run !== run ? 'broken-off' : r.state });
  const step = async (id, from, more) => { const r = await read(key(id)); if (!r || r.state !== from || r.run !== run) throw new Error(`this job is not ${from} here`); await write(key(id), { ...r, ...more }); };
  return {
    /** may this job run now? { run: true } once in its life, else { run: false, state, ... }: what is known of it, or 'expired' or 'no-end' */
    take: inTurn(async (id, until) => {
      const r = await read(key(id));
      if (r && !(r.state === 'taken' && r.run !== run)) return { run: false, ...said(r) };   // taken by an earlier start and never begun: it may
      if (!Number.isSafeInteger(until) || until > now() + longest) return { run: false, state: 'no-end' };
      if (until <= now() || until <= await floor() || (r && r.until <= now())) return { run: false, state: 'expired' };
      await write(key(id), { state: 'taken', until: r ? Math.max(r.until, until) : until, run }); return { run: true };
    }),
    /** say this before the first thing the job does */
    started: inTurn((id) => step(id, 'taken', { state: 'started' })),
    finished: inTurn(async (id, answer) => {
      let used = 0; for (const [, r] of await all()) if (r?.kept) used += r.size;
      const kept = used + answer.length <= keepBytes; if (kept && (await read(key(id)))?.state === 'started') await journal.put(`answer-${id}`, answer);   // the answer first: "finished" is never said of one that is not there
      await step(id, 'started', { state: 'finished', sha: hex(sha256(answer)), size: answer.length, kept });
    }),
    /** 'not-known' | 'taken' | 'started' | 'broken-off' (it began, and the program stopped: never run again) | 'finished' with the answer's hash, and whether it is still kept */
    say: inTurn(async (id) => said(await read(key(id)))),
    answer: inTurn(async (id) => ((await read(key(id)))?.kept ? journal.get(`answer-${id}`) : null)),
    /** the asker has it: the answer goes, the memory of the job stays until its end */
    release: inTurn(async (id) => { const r = await read(key(id)); if (r?.kept) { await write(key(id), { ...r, kept: false }); await journal.del(`answer-${id}`); } }),
    sweep: inTurn(async () => {
      const over = (await all()).filter(([, r]) => r && r.until <= now()); if (!over.length) return;
      await write('forgotten', { until: Math.max(await floor(), ...over.map(([, r]) => r.until)) });   // before anything is forgotten
      for (const [id] of over) { await journal.del(`answer-${id}`); await journal.del(key(id)); }
    }),
  };
}
