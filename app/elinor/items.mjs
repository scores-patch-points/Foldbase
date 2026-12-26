// items.mjs: what is in a space, as texts Elinor can read, each under the address the app opens it by. Read only. Not read: mail (sealed to the owner's devices), logins and keys, and her own conversations.
import { model, readDocument, readFile } from '../connect/data.mjs';
import { deadSet } from '../history.mjs';

const ALL = 1e7;
const said = (v) => (v == null || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** the chats that are with her: a message marked for her, or one of her replies, stands in them */
export const hers = (view) => new Set(view.filter((e) => e.op === 'chatmsg+' && e.body && (e.body.to === 'elinor' || e.body.re)).map((e) => e.body.chat));

export async function itemsOf(space) {
  const m = model(space), out = [], skipped = [];
  const add = (item, type, title, text, more = {}) => { if (text.trim()) out.push({ item, type, title: title || item, text, ...more }); };
  for (const d of m.docs) { let text = ''; try { text = readDocument(space, { document: d.id, max_chars: ALL }).text; } catch (e) { skipped.push([d.id, e.message]); } add(`doc:${d.id}`, d.kind === 'note' ? 'note' : d.kind === 'sheet' ? 'sheet' : 'document', d.title, [d.title, text].filter(Boolean).join('\n\n')); }
  for (const t of m.tables) add(`tb:${t.id}`, 'table', t.name, t.rows.map((r) => t.columns.filter((c) => said(r.v[c.id])).map((c) => `${c.name}: ${said(r.v[c.id])}`).join('; ') + '.').join('\n\n'), { rows: JSON.stringify({ columns: t.columns.map((c) => c.name), rows: t.rows.map((r) => t.columns.map((c) => r.v[c.id] ?? '')) }) });   // the table as it is, for counting and listing over it
  for (const f of m.files) { try { const r = await readFile(space, { file: f.hash, max_chars: ALL }); add(`file:${f.hash}`, 'file', f.name, r.text); } catch (e) { skipped.push([f.name, e.message]); } }
  for (const f of m.forms) { const def = f.conf.def, qs = (def.pages || [{ elements: def.elements || [] }]).flatMap((p) => p.elements || []).map((q) => q.title || q.name).filter(Boolean); add(`form:${f.id}`, 'form', said(def.title), [said(def.title), said(def.description), ...qs].filter(Boolean).join('\n\n')); }
  const view = space.view(), dead = deadSet(view), mine = hers(view), chats = new Map();
  for (const e of view) if (e.op === 'chatmsg+' && !dead.has(e.id) && e.body && !mine.has(e.body.chat) && e.body.text) (chats.get(e.body.chat) || chats.set(e.body.chat, []).get(e.body.chat)).push(String(e.body.text));
  const titles = new Map(view.filter((e) => e.op === 'chat+' && !dead.has(e.id)).map((e) => [e.body.id, e.body.title]));
  for (const [id, msgs] of chats) if (titles.has(id)) add(`chat:${id}`, 'message', titles.get(id), msgs.join('\n\n'));
  return { items: out, skipped };
}
