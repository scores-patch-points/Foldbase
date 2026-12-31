// organ.mjs: a small program the diagnostic call proposes, tried before it is believed. An organ is one function,
//   predict({ idents, files, commits, past }) -> paths
// It never sees the words of an ask, only the names the ask writes as code, so it cannot read language by pattern.
// It is kept only if, on asks it was not shown, it finds more of what the frontier needed than the predictor in use.
// It runs apart: its own process with no file or program access, in a context holding nothing but its input.
import { spawn } from 'node:child_process';
import { termsOf } from '../vendor/fold/fold-chat-scope.js';
import { K } from './predict.mjs';

const ALPHA = 0.05;     // typed gap: how unlikely a run of wins must be by chance
const SIZE = 8_000;     // typed gap: characters of one organ
const WAIT = 10_000;    // typed gap: ms for all its predictions

export const identsOf = (ask) => [...termsOf(ask).idents];

/** why this text may not run as an organ, or '' */
export function compliant(code) {
  if (typeof code !== 'string' || !code.trim()) return 'empty';
  if (code.length > SIZE) return 'too long';
  if (!/\bexport\s+function\s+predict\b/.test(code)) return 'it exports no function predict';   // regex-ok: the shape of a program
  const banned = /\b(import|require|process|globalThis|eval|Function|constructor|__proto__|prototype|RegExp|async|await)\b/.exec(code);   // regex-ok: words of a programming language
  if (banned) return `it uses ${banned[1]}`;
  // a pattern on text is not allowed: any slash that opens a literal rather than divides or starts a comment
  let prev = '';
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') { for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++; prev = 'x'; continue; }
    if (c === '/' && code[i + 1] === '/') { while (i < code.length && code[i] !== '\n') i++; continue; }
    if (c === '/' && code[i + 1] === '*') { const end = code.indexOf('*/', i + 2); i = end < 0 ? code.length : end + 1; continue; }
    if (c === '/') { if (!')]x'.includes(prev || ' ')) return 'it holds a pattern'; prev = '/'; continue; }
    if (c.trim()) prev = /[\w$]/.test(c) ? 'x' : c;   // regex-ok: a character of an identifier
  }
  return '';
}

const RUNNER = `const vm=require('node:vm');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const {code,inputs,wait}=JSON.parse(s);
const c=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});c.json=JSON.stringify(inputs);
process.stdout.write(vm.runInContext(code+String.fromCharCode(10)+';JSON.stringify(JSON.parse(json).map(function(i){return predict(i)}))',c,{timeout:wait}));});`;

export function runOrgan(code, inputs) {
  const why = compliant(code);
  if (why) return Promise.reject(new Error(why));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--permission', '-e', RUNNER], { env: {}, timeout: WAIT, killSignal: 'SIGKILL' });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; if (out.length > 4e6) child.kill('SIGKILL'); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', (code2) => {
      try { if (code2 !== 0) throw 0; resolve(JSON.parse(out).map((got, i) => (Array.isArray(got) ? got.filter((p) => inputs[i].files.includes(p)).slice(0, K) : []))); }
      catch { reject(new Error('it did not run: ' + (err.split('\n').find((l) => l.includes('Error')) || 'stopped'))); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code: code.replace(/\bexport\s+/g, ''), inputs, wait: WAIT / 2 }));   // regex-ok: a keyword of a programming language
  });
}

export const inputFor = ({ ask, files, commits, past }) => ({ idents: identsOf(ask), files, commits, past: past.map((o) => ({ idents: identsOf(o.ask), read: o.read, changed: o.changed })) });

const needed = (o) => [...new Set([...o.changed, ...o.read])];
const recall = (o, got) => needed(o).filter((f) => got.includes(f)).length / needed(o).length;
/** chance of this many wins or more out of wins + losses, were each a coin */
export function chance(wins, losses) {
  let p = 0, term = 0.5 ** (wins + losses);
  for (let k = 0, n = wins + losses; k <= n; k++) { if (k >= wins) p += term; term *= (n - k) / (k + 1); }
  return p;
}

/** the newest third is held out: the diagnostic call is shown only what comes before `split` */
export const split = (list) => Math.ceil((list.length * 2) / 3);

/** list: outcomes oldest first, each { ask, by, read, changed }. filesAt(o) and commitsAt(o): what there was when it was asked. */
export async function trial(code, list, { filesAt, commitsAt }) {
  const use = list.filter((o) => needed(o).length), at = split(use), shown = use.slice(0, at), held = use.slice(at);
  const names = [...new Set(shown.flatMap((o) => Object.keys(o.by || {})))];
  const mean = (who) => shown.reduce((t, o) => t + recall(o, o.by?.[who] || []), 0) / (shown.length || 1);
  const incumbent = names.sort((a, b) => mean(b) - mean(a))[0] || '';   // chosen on the shown part, never on the held
  const inputs = [];
  for (const [i, o] of held.entries()) inputs.push(inputFor({ ask: o.ask, files: await filesAt(o), commits: await commitsAt(o), past: use.slice(0, at + i) }));
  const got = inputs.length ? await runOrgan(code, inputs) : [];
  let wins = 0, losses = 0, mine = 0, theirs = 0, whole = 0;
  held.forEach((o, i) => {
    const a = recall(o, got[i]), b = recall(o, o.by?.[incumbent] || []);
    mine += a; theirs += b; wins += a > b; losses += a < b;
    whole += o.changed.length > 0 && o.changed.every((f) => got[i].includes(f));
  });
  const p = chance(wins, losses), n = held.length;
  return { held: n, incumbent, recall: n ? mine / n : 0, incumbentRecall: n ? theirs / n : 0, wins, losses, chance: p, whole, keep: wins > losses && p < ALPHA };
}
