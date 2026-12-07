// forget.mjs: a reply keeps the words it quoted. When the thing quoted is deleted for good, those words must stop being shown, though the conversation stays.
// goneAddrs reads the log for what is tombstoned; forget returns the chats with every reply that drew on such a thing emptied of it. Nothing is written.
const ADDR = { 'doc+': (b) => 'doc:' + b.id, 'file+': (b) => 'file:' + b.hash, 'tb+': (b) => 'tb:' + b.id, 'cal+': (b) => 'cal:' + b.id, 'ct+': (b) => 'ct:' + b.id, 'mail+': (b) => 'mail:' + b.id };
export const FORGOTTEN = 'This reply quoted something that has since been deleted forever.';

/** the addresses of things deleted forever; one that still has a copy that was not (the same file added twice) is not gone */
export function goneAddrs(log) {
  const tombs = new Set(log.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of));
  const gone = new Set(), kept = new Set();
  if (!tombs.size) return gone;
  for (const e of log) { const f = ADDR[e.op]; if (f && e.body) (tombs.has(e.id) ? gone : kept).add(f(e.body)); }
  for (const a of kept) gone.delete(a);
  return gone;
}

const drew = (m, gone) => (m.cites || []).some((a) => gone.has(a)) || (m.sources || []).some((s) => gone.has(s.addr));

export function forget(chats, gone) {
  if (!gone.size) return chats;
  return chats.map((c) => {
    if (!c.msgs.some((m) => drew(m, gone) || (m.att || []).some((a) => gone.has((a.kind === 'table' ? 'tb' : a.kind) + ':' + a.id)))) return c;
    return { ...c, msgs: c.msgs.map((m) => {
      const att = (m.att || []).filter((a) => !gone.has((a.kind === 'table' ? 'tb' : a.kind) + ':' + a.id));
      return drew(m, gone) ? { ...m, att, text: FORGOTTEN, cites: [], sources: [], statements: [], facts: [], checks: [] } : { ...m, att };
    }) };
  });
}
