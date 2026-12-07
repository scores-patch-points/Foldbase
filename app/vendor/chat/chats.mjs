// chats.mjs: conversations and their projects, as entries. A chat is a `chat+` entry (id, title, projectId, parentId); a message is a `chatmsg+` entry;
// a rename or move is `chat=`. Deleting a chat retracts its entry, so it comes back from the bin like anything else. The page folds entries in order with
// foldEntry, and builds the entries to write with the helpers below; nothing here holds state of its own.
export const OPS = ['chat+', 'chatmsg+', 'chat='];

/** fold one live entry into S.chats (newest chat first, messages in log order) */
export function foldEntry(S, e) {
  const b = e.body || {};
  S.chats = S.chats || [];
  if (e.op === 'chat+') S.chats.unshift({ id: b.id, title: b.title || '', projectId: b.projectId || null, parentId: b.parentId || null, msgs: [], eid: e.id, ts: e.ts });
  else if (e.op === 'chat=') { const c = S.chats.find((x) => x.id === b.id); if (c) { if (b.title != null) c.title = b.title; if ('projectId' in b) c.projectId = b.projectId; } }
  else if (e.op === 'chatmsg+') {
    const c = S.chats.find((x) => x.id === b.chat);
    if (c) c.msgs.push({ id: b.id, role: b.role === 'user' ? 'user' : 'sys', text: String(b.text || ''), att: b.att || [], checks: b.checks || [], facts: b.facts || [], tools: b.tools || [], cites: b.cites || [], sources: Array.isArray(b.sources) ? b.sources : [], statements: Array.isArray(b.statements) ? b.statements : [], account: b.account || null, reworded: b.reworded || null, ts: e.ts, eid: e.id });
  }
}
export const chatEntry = ({ id, title = '', projectId = null, parentId = null }) => ({ op: 'chat+', body: { id, title, projectId, parentId } });
export const msgEntry = (chat, id, m) => ({ op: 'chatmsg+', body: { chat, id, role: m.role, text: m.text || '', att: (m.att || []).map((a) => ({ kind: a.kind, id: a.id, name: a.name })), checks: m.checks || [], facts: (m.facts || []).slice(0, 8), tools: m.tools || [], cites: m.cites || [], sources: (m.sources || []).slice(0, 8).map((x) => ({ n: x.n, addr: x.addr, kind: x.kind, title: x.title, at: x.at, of: x.of, text: String(x.text || '').slice(0, 700), how: x.how || '' })), statements: (m.statements || []).slice(0, 60).map((x) => ({ text: String(x.text).slice(0, 400), src: x.src, found: x.found })), ...(m.account ? { account: m.account } : {}), ...(m.reworded ? { reworded: m.reworded } : {}) } });
export const titleOf = (q) => { const s = String(q || '').trim().replace(/\s+/g, ' '); return s.length > 40 ? s.slice(0, 39).trimEnd() + '…' : s; };   // regex-ok: whitespace

/** a chat and everything under it (threads started from it) */
export function descendants(chats, id) {
  const out = new Set([id]); let ch = true;
  while (ch) { ch = false; for (const c of chats) if (!out.has(c.id) && c.parentId && out.has(c.parentId)) { out.add(c.id); ch = true; } }
  return out;
}
/** the sidebar list as data: loose chats, then each project with its chats; threads nest under their parent */
export function tree(chats, projects, collapsed = {}) {
  const kids = (id) => chats.filter((c) => c.parentId === id);
  const node = (c, depth) => ({ chat: c, depth, collapsed: !!collapsed[c.id], hasKids: kids(c.id).length > 0, kids: collapsed[c.id] ? [] : kids(c.id).map((k) => node(k, depth + 1)) });
  return {
    loose: chats.filter((c) => !c.projectId && !c.parentId).map((c) => node(c, 0)),
    projects: projects.map((p) => ({ project: p, collapsed: !!collapsed[p.id], chats: collapsed[p.id] ? [] : chats.filter((c) => c.projectId === p.id && !c.parentId).map((c) => node(c, 1)) })),
  };
}
/** how many earlier messages to keep out of the page until asked: a long chat paints only its tail */
export const WINDOW = 120;
export const windowed = (msgs, showAll) => (showAll || msgs.length <= WINDOW ? { shown: msgs, hidden: 0 } : { shown: msgs.slice(-WINDOW), hidden: msgs.length - WINDOW });
