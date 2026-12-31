// hunt.mjs: the scenarios of queue.test.mjs, each many times, with every random number seeded so that a failure can be played again.   node hunt.mjs [from] [to] [part of a name]
import fs from 'node:fs';
import assert from 'node:assert/strict';
const from = Number(process.argv[2] || 1), to = Number(process.argv[3] || 50), only = process.argv[4] || '';
let src = fs.readFileSync(new URL('./queue.test.mjs', import.meta.url), 'utf8').split('\n').filter((l) => !l.startsWith('import ')).join('\n').replaceAll('seed = 7', 'seed = globalThis.SEED').replace('[7, 104, 204, 208]', '[globalThis.SEED]');
const { makeQueue } = await import('../queue.mjs'), all = []; new Function('test', 'assert', 'makeQueue', src)((name, f) => all.push([name, f]), assert, makeQueue);
const bad = {}; let n = 0;
for (const [name, f] of all) { if (!name.includes(only) || (!only && /60|300 devices|coming back|files go/.test(name))) continue;
  for (let s = from; s <= to; s++) { let x = s * 2654435761 % 2147483648; Math.random = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; globalThis.SEED = s; n++; try { await f(); } catch (e) { (bad[name] ||= []).push([s, String(e.message).split('\n')[0].slice(0, 90)]); } } }
console.log(JSON.stringify({ runs: n, bad }, null, 1));
