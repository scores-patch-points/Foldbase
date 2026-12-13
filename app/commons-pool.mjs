// commons-pool.mjs: who holds what for a pocket, and fair shares, from the log alone.
//
// NUL is the starting place: nothing recorded = nothing held. Only a file+ (what, how big) plus a keep= (where, or default-everywhere) moves a balance.
// A new file, a new member, a retracted keep all start from zero and move only on what the log says. The computation is local (this device's view of a shared
// log); nothing is written, shared, or decided about anyone. Fairness is proportional (Ostrom #2 congruence): a device holding twice the bytes carries
// twice the weight, and the shares always sum to what is held. A peer that takes without holding shows up as a zero here, which is what peer reluctance
// (commons-peer.mjs) backs off from — graduated, reversible, never a verdict.
export function poolBalances(entries, members = []) {
  const all = new Map();
  for (const e of entries || []) if (e && typeof e.id === 'string') all.set(e.id, e);
  const gone = new Set();
  for (const e of all.values()) if (e.kind === 'retract') for (const id of e.of || []) gone.add(id);
  const live = (e) => e && !gone.has(e.id);
  const files = new Map();   // hash -> { size, keep: [nodes] | null (everywhere) }
  for (const e of all.values()) {
    if (!live(e) || !e.body || typeof e.body.hash !== 'string') continue;
    if (e.kind === 'file+') {
      const f = files.get(e.body.hash) || { size: 0, keep: null, fileId: null };
      if (Number.isSafeInteger(e.body.size) && e.body.size >= 0 && e.body.size > f.size) { f.size = e.body.size; f.fileId = e.id; }
      files.set(e.body.hash, f);
    } else if (e.kind === 'keep=') {
      const f = files.get(e.body.hash) || { size: 0, keep: null, fileId: null };
      f.keep = Array.isArray(e.body.nodes) ? [...new Set(e.body.nodes)] : null;
      f.keepId = e.id;
      files.set(e.body.hash, f);
    }
  }
  const want = [...new Set(members || [])];
  const out = {};
  for (const m of want) out[m] = { bytes: 0, files: [] };
  let totalBytes = 0, totalFiles = 0;
  for (const [hash, f] of files) {
    if (!f.size) continue;
    totalFiles++;
    const holders = f.keep || want;
    for (const h of holders) {
      if (!out[h]) out[h] = { bytes: 0, files: [] };
      out[h].bytes += f.size;
      out[h].files.push(hash);
      totalBytes += f.size;
    }
  }
  for (const m of Object.keys(out)) out[m].share = totalBytes ? out[m].bytes / totalBytes : 0;
  return { balances: out, totalBytes, totalFiles };
}
