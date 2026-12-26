#!/usr/bin/env node
// courier.mjs: carries between a Foldbase space and the desk Elinor reads (on this computer). It is a member of the space, like another device, and the only part that syncs.
//   FOLDBASE_LINK="eodb-join:..." node app/elinor/courier.mjs <desk folder>
// FOLDBASE_LINK: a link that can edit (she writes replies). FOLDBASE_DIR: where this computer keeps its sealed copy. Cut her off in the app: Devices, remove "Elinor".
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { Session } from '../connect/session.mjs';
import { deadSet } from '../history.mjs';
import { openDesk, sha } from './desk.mjs';
import { itemsOf } from './items.mjs';

export const REMOVED = 'Removed: what this came from was deleted.';
const id = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const quote = (t) => `“${t.trim()}”`;

/** her reply, as her side left it, in the words and sources the chat shows */
export function composed(reply) {
  const lines = [], sources = [], cites = []; let offer = null;
  const source = (x) => { if (!cites.includes(x.item)) { cites.push(x.item); sources.push({ n: cites.length, addr: x.item, kind: x.item.split(':')[0], title: x.title, at: 1, of: 1, text: x.t, how: '' }); } };
  for (const o of reply.out || []) {
    if (o.shelf) {
      const { answers = [], near, gap } = o.shelf;
      for (const x of answers) { lines.push(`${quote(x.t)} — ${x.title}`); source(x); }
      if (!answers.length && !o.shelf.table) { lines.push(gap || 'Nothing in your Foldbase answers that.'); if (near?.length) { lines.push('Closest, not an answer:'); for (const x of near) { lines.push(`${quote(x.t)} — ${x.title}`); source(x); } } }
      // counted or listed over a table itself: how many rows hold what was named, and the first of them
      for (const t of o.shelf.table?.tables || []) { const what = t.held.map((w) => `“${w}”`).join(' and ');
        lines.push(`From the table ${t.title}: ${t.count} of ${t.of} rows hold ${what}${t.under.length ? ` under ${t.under.join(' or ')}` : ''}.${t.passed?.length ? ` I passed over ${t.passed.map((w) => `“${w}”`).join(', ')}: the table does not hold it.` : ''}`);
        if (o.shelf.table.list || t.count <= 10) for (const r of t.rows) lines.push(`- ${r}`); if (t.count > t.rows.length && o.shelf.table.list) lines.push(`and ${t.count - t.rows.length} more.`);
        source({ item: t.item, title: t.title, t: `${t.count} of ${t.of} rows` }); }
    } else if (o.offer) { offer = o.offer; lines.push(`I can look on the web. I would send only: “${o.offer.sends}”`); }
    else if (o.note) lines.push(o.note);
    else if (o.error) lines.push(o.error);
    else if (o.found) lines.push(foundText(o.found));
  }
  if (reply.found) lines.push(foundText(reply.found));
  if (reply.text) lines.push(reply.text);
  const plain = lines.join('\n') || 'I have nothing to say to that yet.';
  // ROOM FOR HER MOUTH (optional, off; built elsewhere): a reply may carry { worded: { text } }, her plain words put another way. Then both go to the space and the chat says which is which; without it, her plain words only
  const worded = typeof reply.worded?.text === 'string' && reply.worded.text.trim() ? { mouth: true, plain } : {};
  return { text: worded.mouth ? reply.worded.text : plain, ...worded, sources, cites, ...(offer ? { offer } : {}) };
}
function foundText(F) {
  if (F.gap) return F.gap;
  const out = F.none ? ['No source I read answers it.'] : [];
  for (const g of F.groups || []) out.push(`${g.head}:`, ...g.lines.map((l) => `${l.t}${l.ref ? ` [${l.ref}]` : ''}`));
  (F.refs || []).forEach((r, i) => out.push(`[${i + 1}] ${r.title || ''} ${r.url || r.path || ''}`.trim()));
  if (F.foot) out.push(F.foot);
  return out.join('\n') || 'I found nothing.';
}

export async function makeCourier({ session, dir }) {
  const desk = openDesk(dir);
  const known = () => { const m = new Map(); for (const e of desk.mine()) if (e.kind === 'space.item') m.set(e.body.item, e.body); else if (e.kind === 'space.gone') m.delete(e.body.item); return m; };
  async function once() {
    const space = await session.fresh(); session.nameMe();
    // 1. what is in the space. A changed item is a gone one and a new one: what she took from the old words goes too
    const { items, skipped } = await itemsOf(space), had = known(), now = new Map(items.map((x) => [x.item, x])), deleted = [];
    for (const [item, was] of had) { const is = now.get(item); if (is && sha(is.text) === was.hash && is.title === was.title) continue; desk.say('space.gone', item, { item }); if (![...now.values()].some((x) => sha(x.text) === was.hash)) desk.drop(was.hash); if (was.rows && ![...now.values()].some((x) => x.rows && sha(x.rows) === was.rows)) desk.drop(was.rows); if (!is) deleted.push(item); }
    const still = known();
    for (const x of items) if (!still.has(x.item)) desk.say('space.item', x.item, { item: x.item, hash: desk.put(x.text), type: x.type, title: x.title, ...(x.rows ? { rows: desk.put(x.rows) } : {}) });
    // 2. her replies that quote a deleted item say so instead
    let view = space.view(), dead = deadSet(view), wrote = false;
    const msgs = () => view.filter((e) => e.op === 'chatmsg+' && !dead.has(e.id) && e.body);
    for (const e of msgs()) if (e.body.re && (e.body.cites || []).some((c) => deleted.includes(c))) {
      space.append('retract', { of: e.id, why: 'its source was deleted' });
      space.append('chatmsg+', { chat: e.body.chat, id: id(), role: 'sys', text: REMOVED, re: e.body.re, att: [], checks: [], facts: [], tools: [], cites: [], sources: [] }); wrote = true;
    }
    // 3. what was said to her, and presses
    const carried = new Set(desk.mine().filter((e) => e.kind === 'space.message' || e.kind === 'space.look').map((e) => e.body.id)), all = msgs();
    for (const e of all) {
      const b = e.body; if (b.to !== 'elinor' || b.role !== 'user' || carried.has(b.id)) continue;
      if (b.mark) continue;   // a mark on a reply of hers is not said to her: it is carried below
      if (b.look) {   // the words that may be sent are the ones SHE offered, read from her own reply, never from the press
        const offered = all.find((x) => x.body.re === b.look.re && x.body.offer);
        if (offered) desk.say('space.look', b.id, { id: b.id, chat: b.chat, question: offered.body.offer.question, sends: offered.body.offer.sends });
      } else desk.say('space.message', b.id, { id: b.id, chat: b.chat, text: String(b.text || '') });
    }
    const marked = new Set(desk.mine().filter((e) => e.kind === 'space.mark').map((e) => e.body.id));
    for (const e of all) {
      const b = e.body; if (!b.mark || b.role !== 'user' || marked.has(b.id)) continue;
      // what was said and what she replied go beside the mark as a file, for a keeper of tests (marks.mjs). A reply that quotes an item is left out: a kept test must not outlive a deleted item's words
      const asked = all.find((x) => x.body.id === b.mark.re), reply = all.find((x) => x.id === b.mark.of), quotes = !!(reply?.body.cites || []).length;
      if (asked) desk.keepMark(b.id, { id: b.id, said: String(asked.body.text || ''), reply: reply && !quotes ? String(reply.body.plain || reply.body.text || '') : null, ...(quotes ? { quoted: true } : {}), ...(b.mark.right ? { right: String(b.mark.right) } : {}) });
      desk.say('space.mark', b.id, { id: b.id, of: b.mark.of, re: b.mark.re || null, ...(b.mark.right ? { right: String(b.mark.right) } : {}) });
    }
    // 4. what she says
    const posted = new Set(msgs().map((e) => e.body.re).filter(Boolean)), asked = new Map(all.map((e) => [e.body.id, e.body]));
    const taken = new Set();   // removed only after every reply was looked at: two replies may name one file
    for (const r of desk.theirs()) {
      const b = r.body, text = desk.blob(b.blob); if (text === null) continue;
      if (!posted.has(b.re) && asked.has(b.re)) { space.append('chatmsg+', { chat: b.chat, id: id(), role: 'sys', re: b.re, ms: b.ms, att: [], checks: [], facts: [], tools: [], ...composed(JSON.parse(text)) }); wrote = true; }
      taken.add(b.blob);
    }
    if (wrote) await session.saved();
    for (const k of taken) desk.took(k);
    return { items: items.length, skipped };
  }
  return { once, desk };
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { console.error('node app/elinor/courier.mjs <desk folder>   (FOLDBASE_LINK set)'); process.exit(2); }
  const session = Session.fromEnv(process.env, { write: true, who: 'Elinor', syncMs: 1500 });
  const courier = await makeCourier({ session, dir: path.resolve(dir) });
  let last = '';
  for (;;) {
    try { const r = await courier.once(); const line = `${r.items} items${r.skipped.length ? `, ${r.skipped.length} not readable` : ''}`; if (line !== last) console.log(last = line); }
    catch (e) { console.error(`courier: ${e.message}`); }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}
