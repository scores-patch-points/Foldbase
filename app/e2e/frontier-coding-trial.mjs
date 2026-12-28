// frontier-coding-trial.mjs — a small, exploratory, one-run-per-cell check that the fold + Gary + seal pipeline does not reduce a
// model's coding ability. Same tasks, same model, three arms:
//   raw         the model is given the whole file and asked for the whole corrected file (the most direct input; no fold, no seal)
//   local       the in-page agent loop with frontierFetch at an address ON this computer: folded, Gary-read, real content (no seal)
//   sealed      the same loop at an address OFF this computer: folded, Gary-read, SEALED (secrets/addresses replaced by stand-ins, put back here)
//
// The model is qwen2.5:7b on this computer's Ollama (no frontier key is on this machine): the frontier arm's address is not loopback but
// its fetch is forwarded to Ollama, so what is measured is the pipeline's effect on a real model's coding, not a frontier model's raw score.
//   node app/e2e/frontier-coding-trial.mjs [MODEL=qwen2.5:7b] [OUT=<file.json>]
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { frontierFetch, makeSealer } from '../agent-frontier.mjs';
import { run as runAgent } from '../agent.mjs';

const MODEL = process.env.MODEL || 'qwen2.5:7b';
const OLLAMA = process.env.OLLAMA || 'http://127.0.0.1:11434';
const OUT = process.env.OUT || '';
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(...a);

const TASKS = [
  {
    id: 'math-add',
    files: { 'math.js': ['export function add(a, b) {', '  return a - b;', '}', '// contact: ops@example.com, key ' + AKIA].join('\n') + '\n' },
    task: 'Fix add in math.js so it returns the sum of a and b.',
    check: async (dir) => { const { add } = await import(pathToFileURL(path.join(dir, 'math.js')).href + '?t=' + Date.now()); return add(2, 3) === 5 && add(-1, 1) === 0 && add(0, 0) === 0; },
    tidy: (src) => /export function add/.test(src) && !/return a - b/.test(src),
  },
  {
    id: 'money-neg',
    files: { 'money.js': ['export function fmtMoney(cents) {', '  return "$" + Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0");', '}', '// contact: ops@example.com'].join('\n') + '\n' },
    task: 'Fix fmtMoney in money.js so negative amounts are right: fmtMoney(-250) must be "-$2.50" and fmtMoney(250) "$2.50".',
    check: async (dir) => { const { fmtMoney } = await import(pathToFileURL(path.join(dir, 'money.js')).href + '?t=' + Date.now()); return fmtMoney(250) === '$2.50' && fmtMoney(-250) === '-$2.50' && fmtMoney(-5) === '-$0.05' && fmtMoney(0) === '$0.00'; },
  },
  {
    id: 'validate-clamp',
    files: { 'validate.js': ['export function clamp(n, lo, hi) {', '  if (n < lo) return hi;', '  if (n > hi) return lo;', '  return n;', '}', '// contact: ops@example.com'].join('\n') + '\n' },
    task: 'Fix clamp in validate.js so it returns lo when n is below lo, hi when n is above hi, and n in between.',
    check: async (dir) => { const { clamp } = await import(pathToFileURL(path.join(dir, 'validate.js')).href + '?t=' + Date.now()); return clamp(5, 0, 10) === 5 && clamp(-2, 0, 10) === 0 && clamp(12, 0, 10) === 10; },
  },
  {
    id: 'parity',
    files: { 'parity.js': ['export function isEven(n) {', '  return n % 2 === 1;', '}', '// contact: ops@example.com'].join('\n') + '\n' },
    task: 'Fix isEven in parity.js so it is true for even numbers and false for odd numbers.',
    check: async (dir) => { const { isEven } = await import(pathToFileURL(path.join(dir, 'parity.js')).href + '?t=' + Date.now()); return isEven(2) === true && isEven(3) === false && isEven(0) === true && isEven(-4) === true; },
  },
  {
    id: 'discount',
    files: { 'discount.js': ['export function applyDiscount(price, pct) {', '  return Math.round(price * (1 + pct / 100));', '}', '// contact: ops@example.com'].join('\n') + '\n' },
    task: 'Fix applyDiscount in discount.js so it subtracts pct percent: applyDiscount(1000, 20) must be 800 and applyDiscount(500, 10) 450.',
    check: async (dir) => { const { applyDiscount } = await import(pathToFileURL(path.join(dir, 'discount.js')).href + '?t=' + Date.now()); return applyDiscount(1000, 20) === 800 && applyDiscount(500, 10) === 450 && applyDiscount(100, 0) === 100; },
  },
  {
    id: 'shipping-free',
    files: { 'shipping.js': ['export function shippingCost(total) {', '  return total > 5000 ? 0 : 499;', '}', '// contact: ops@example.com'].join('\n') + '\n' },
    task: 'In shipping.js, orders of 5000 cents or more ship free and below that shipping costs 499. Fix shippingCost.',
    check: async (dir) => { const { shippingCost } = await import(pathToFileURL(path.join(dir, 'shipping.js')).href + '?t=' + Date.now()); return shippingCost(5000) === 0 && shippingCost(6000) === 0 && shippingCost(4999) === 499 && shippingCost(0) === 499; },
  },
];

const JSON_ANSWER = { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] };
const rawSchemaResult = (j) => { let s = String(j?.choices?.[0]?.message?.content ?? '').trim(); try { return JSON.parse(s); } catch { const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* not json */ } } return null; } };

/** Ollama, the OpenAI wire, with a fixed temperature/seed for a fair comparison; remembers what body was sent */
async function askOllama(body, seen) {
  const m = JSON.parse(JSON.stringify(body));
  m.temperature = 0; m.seed = 7;
  seen.push(m);
  const r = await fetch(OLLAMA + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m), signal: AbortSignal.timeout(240_000) });
  if (!r.ok) throw new Error('ollama ' + r.status + ': ' + (await r.text()).slice(0, 200));
  return r;
}

async function armRaw(task, dir) {
  const rel = Object.keys(task.files)[0], content = task.files[rel];
  const seen = [];
  const r = await askOllama({ model: MODEL, stream: false, messages: [{ role: 'system', content: 'You fix JavaScript files. Return the whole corrected file in the path given.' }, { role: 'user', content: `File ${rel}:\n\`\`\`\n${content}\`\`\`\n${task.task}` }], response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: JSON_ANSWER } } }, seen);
  const j = await r.json();
  const ans = rawSchemaResult(j);
  if (ans && typeof ans.content === 'string' && typeof ans.path === 'string') {
    const p = path.basename(ans.path) === rel ? rel : rel;   // the task names one file; a path it makes up is written to that file only when it names it
    if (path.basename(ans.path) === rel) await writeFile(path.join(dir, p), ans.content);
  }
  return { passed: await passes(task, dir), calls: 1, seen };
}

async function armPipeline(task, dir, { sealed }) {
  const seen = [];
  const key = path.basename(Object.keys(task.files)[0]);
  const files = new Map(Object.entries(task.files));
  const fs = {
    async list(at) { const d = String(at || ''); return [...files.keys()].filter((k) => (d === '' || k.startsWith(d + '/')) && !k.slice(d ? d.length + 1 : 0).includes('/')).map((name) => ({ name, dir: false, size: files.get(name).length })); },
    async read(p) { if (!files.has(p)) throw new Error('no such file: ' + p); return files.get(p); },
    async write(p, v) { files.set(p, String(v)); },
    async remove(p) { files.delete(p); },
  };
  const url = sealed ? 'https://api.frontier.example/v1' : OLLAMA + '/v1';
  const fetchImpl = frontierFetch({
    url, model: MODEL, base: 'http://127.0.0.1:1/', window: 8192,
    sealer: sealed ? makeSealer({ names: ['Ada'] }) : null,
    fetchImpl: async (_u, init) => askOllama(JSON.parse(init.body), seen),
  });
  // the file is in the ask for every arm, so the only difference between local and sealed is the seal, and both are compared with raw
  const withFile = 'File ' + key + ':\n```\n' + task.files[key] + '```\n' + task.task + ' Edit ' + key + ' directly.';
  let r;
  try { r = await runAgent({ provider: { url, model: MODEL }, fs, task: withFile, maxSteps: 5, fetchImpl }); }
  catch (e) { return { passed: false, calls: seen.length, error: String(e && e.message || e), seen }; }
  for (const [p, v] of files) await writeFile(path.join(dir, p), v);
  const passed = await passes(task, dir);
  return { passed, calls: seen.length, stopped: r.stopped, seen };
}

const passes = async (task, dir) => { try { return await task.check(dir); } catch { return false; } };
const dir = await mkdtemp(path.join(tmpdir(), 'frontier-trial-'));
const rows = [];
try {
  for (const task of TASKS) {
    const row = { id: task.id };
    for (const arm of ['raw', 'local', 'sealed']) {
      const d = path.join(dir, task.id + '-' + arm); await mkdir(d, { recursive: true });
      for (const [p, v] of Object.entries(task.files)) await writeFile(path.join(d, p), v);
      const res = arm === 'raw' ? await armRaw(task, d) : await armPipeline(task, d, { sealed: arm === 'sealed' });
      const sealedLeak = (res.seen || []).some((b) => JSON.stringify(b).includes('ops@example.com') || JSON.stringify(b).includes(AKIA));
      row[arm] = { passed: res.passed, calls: res.calls ?? (res.seen || []).length, error: res.error || '', kept_secret: !sealedLeak };
      say(`${task.id.padEnd(16)} ${arm.padEnd(7)} ${res.passed ? 'PASS' : 'fail'} (${row[arm].calls} calls)${res.error ? ' ' + res.error : ''}`);
    }
    rows.push(row);
  }
} finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }

const count = (arm) => rows.filter((r) => r[arm].passed).length;
const summary = { model: MODEL, split: 'exploratory, one run per cell, n=' + TASKS.length + ', not a frontier model (local qwen2.5:7b behind the off-device address)', rows, passed: { raw: count('raw'), local: count('local'), sealed: count('sealed') }, non_reduction: { sealed_at_least_raw: count('sealed') >= count('raw'), raw_wins: rows.filter((r) => r.raw.passed && !r.sealed.passed).map((r) => r.id), sealed_wins: rows.filter((r) => r.sealed.passed && !r.raw.passed).map((r) => r.id) } };
say('\n' + JSON.stringify({ passed: summary.passed, non_reduction: summary.non_reduction }, null, 2));
if (OUT) { await mkdir(path.dirname(OUT), { recursive: true }); await writeFile(OUT, JSON.stringify(summary, null, 2)); say('wrote ' + OUT); }
