// stand-ins for the storage a large file can live in, for tests: nothing here speaks to a real service.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { runs } from '../bulk-places.mjs';

export const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
/** a file whose bytes are made as they are read, so a test can hand over one of any size. `most` is the most that was asked for at once. */
export const madeFile = (name, size, seed = 1, type = 'application/octet-stream') => {
  const f = { name, size, type, seed, most: 0, reads: 0, at(i) { return (i * 31 + (i >> 13) + f.seed * 7) & 255; }, slice(a, b) { a = Math.max(0, a); b = Math.min(size, b); return { async arrayBuffer() { f.reads++; f.most = Math.max(f.most, b - a); const out = new Uint8Array(Math.max(0, b - a)); for (let i = 0; i < out.length; i++) out[i] = f.at(a + i); return out.buffer; } }; } };
  return f;
};
/** an account at a cloud: what it holds, by name, and what was asked of it. `rule.put(tag, i, bytes)` may throw. Two devices signed in to one account share it. */
export const account = () => { const a = { held: new Map(), puts: 0, gets: 0, rule: {}, slow: 0 }; return a; };
export const cloud = (accounts) => (kind, config, { folder } = {}) => {
  const a = kind === 'device' ? folder : accounts[config.account];
  if (!a) throw Object.assign(new Error('refused'), { status: 401 });
  return {
    async put(tag, i, bytes, { signal } = {}) {
      a.puts++; const wait = a.rule.put?.(tag, i, bytes); if (wait) await wait;
      if (a.slow) await new Promise((ok, no) => { const t = setTimeout(ok, a.slow); signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('stopped')); }); });
      a.held.set(`${tag}/${i}`, Uint8Array.from(bytes));
    },
    async get(tag, i) { a.gets++; const wait = a.rule.get?.(tag, i); if (wait) await wait; return a.held.get(`${tag}/${i}`) || null; },
    async have(tag) { return runs([...a.held.keys()].filter((k) => k.startsWith(`${tag}/`)).map((k) => Number(k.split('/')[1]))); },
    async cut(tag, i) { a.held.delete(`${tag}/${i}`); },
    async drop(tag) { for (const k of [...a.held.keys()]) if (k.startsWith(`${tag}/`)) a.held.delete(k); },
  };
};
export const makeStores = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
export const spaceWith = (accounts, extra = {}, bulk = {}) => openSpace({ name: 'eodb', ...makeStores(), cells, autosync: false, syncMs: 3_600_000, bulk: { open: cloud(accounts), quiet: () => true, net: () => ({}), sleep: async () => {}, ...bulk }, ...extra });
