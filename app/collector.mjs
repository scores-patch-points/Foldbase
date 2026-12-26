// collector.mjs: empty every inbox a space has, into the space. Run by a screenless node left on at home (headless.mjs --collect), so things wait on
// the server only seconds; the space's own routes then carry them to every device. An item is removed from the server only after it is saved here.
//   a form's answers            -> rows of the form's table
//   anything sent to an address -> a row of that inbox's table, and an `auto-event` whose path is the address's label, so automations can act on it
// A node that also runs automations says so on each visit (`runsEvery`, in seconds): a Cloudflare inbox then leaves its automations to this node.
import { isSealed } from './owner-fields.mjs';
import { collect as collectForm, openSealed, answerEvent, foldForms, claimedTime } from './forms.mjs';
import { inboxClient, addressSource, shareOwnerKeys } from './inbox/client.mjs';
import * as M from './forms-matrix.mjs';
import { materialize } from './relational.mjs';
import { sha } from './engine.mjs';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const FIELDS = [['at', 'Received', 'datetime'], ['to', 'Address', 'text'], ['type', 'Type', 'text'], ['text', 'Content', 'longtext'], ['file', 'File', 'attach']];

/** the forms the space holds, each as its owner has it (forms.mjs foldForms): answers are opened and filed with that. Inboxes are read with space.inboxAccounts(). */
const heldForms = (space) => [...foldForms(space.view(), space.owner()).values()];

const tableNow = (space, id) => { const t = materialize(space.view()).tables.find((x) => x.id === id); return t && { id: t.id, ws: t.ws, name: t.name, f: t.columns.map((c) => ({ id: c.id, n: c.name, t: c.type })), r: t.rows }; };
async function keepFile(space, ws, name, type, bytes) {
  const hash = sha(bytes);
  space.blobs.put(hash, bytes, type, { again: true });
  space.append('file+', { ws, hash, name, size: bytes.length, type, at: 'Today' });
}
const saved = async (space) => { await space.settle(); await space.blobs.settled(); };

/** the table an inbox's plain arrivals go into, made the first time (the same ids on every device) */
function inboxTable(space, account) {
  const id = `tinbox_${account.id.slice(0, 12)}`;
  let t = tableNow(space, id);
  if (!t) {
    const ws = space.view().find((e) => e.op === 'ws+')?.body.id || 'w1';
    space.append('tb+', { id, ws, name: 'Inbox' });
    for (const [k, n, type] of FIELDS) space.append('fld+', { tb: id, id: `${id}_${k}`, n, t: type });
    t = tableNow(space, id);
  }
  return t;
}

async function takeArrivals(space, account, boundToForms, fetcher, runsEvery) {
  const c = inboxClient(account, fetcher);
  let added = 0, unreadable = 0;
  for (const item of await c.items(runsEvery)) {
    if (boundToForms.has(item.address)) continue;
    let bytes;
    try { bytes = await c.get(item.name); } catch (e) { if (e.status === 404) continue; throw e; }
    const got = await openSealed(account.priv, item.address, bytes);
    if (!got || (typeof got.text !== 'string' && typeof got.base64 !== 'string')) { unreadable++; continue; }
    // a stranger wrote this: whatever it breaks, it is counted and left on the server, and the rest still come
    let fresh = false;
    try {
      const t = inboxTable(space, account), rid = `rsub_${item.name.slice(33)}`;
      if (!t.r.some((r) => r.id === rid)) {
        const label = account.addresses?.[item.address]?.label || item.address.slice(0, 8), type = typeof got.type === 'string' ? got.type.slice(0, 120) : '';
        const when = new Date(claimedTime(got.at, item.at) || item.at), v = { [`${t.id}_at`]: when.toISOString().slice(0, 16).replace('T', ' '), [`${t.id}_to`]: label, [`${t.id}_type`]: type };
        let file = null;
        if (typeof got.text === 'string' && got.text.length <= 20000) v[`${t.id}_text`] = got.text;
        else {
          file = `${item.name.slice(33, 39)}-from-${[...label].map((ch) => (ch === '/' || ch === '\\' ? '_' : ch)).join('').slice(0, 60)}`;
          v[`${t.id}_file`] = file;
        }
        const body = typeof got.text === 'string' ? parse(got.text) ?? got.text : { file };
        space.append('auto-event+', { path: label, body, headers: { ...(got.headers || {}), 'content-type': type }, ts: when.getTime() });
        if (file) await keepFile(space, t.ws, file, type, typeof got.text === 'string' ? new TextEncoder().encode(got.text) : new Uint8Array(Buffer.from(got.base64, 'base64')));
        space.append('row+', { tb: t.id, id: rid, v });
        fresh = true;
      }
    } catch { unreadable++; continue; }
    await saved(space);   // outside the catch above: a full disk is this device's failure. Also for a row already here: it may be in memory only
    if (fresh) added++;
    await c.remove(item.name);
  }
  return { added, unreadable };
}

export async function collectSpace(space, { fetcher, runsEvery } = {}) {
  await shareOwnerKeys(space);   // on one of the owner's devices: a device marked as theirs since can publish
  const forms = heldForms(space), inboxes = space.inboxAccounts().use, out = { added: 0, unreadable: 0, errors: [] };
  const tally = (r) => { out.added += r.added; out.unreadable += r.unreadable; };
  for (const { id, tb, conf } of forms) {
    const table = tableNow(space, tb);
    if (!table || !conf.key || isSealed(conf.key.priv)) continue;   // the form's key is for the owner's devices (owner-fields.mjs): another device has nothing to open answers with
    // the inbox holding the form's address, at the address this device uses for it (the form may name one a linked device moved it to)
    const account = conf.via === 'inbox' && conf.server && (inboxes.find((a) => a.server === conf.server && a.addresses?.[id]) || inboxes.find((a) => a.addresses?.[id]));
    const server = account ? addressSource(account, id, fetcher, runsEvery) : conf.via === 'matrix' && conf.matrix?.room ? M.inboxOf({ inbox: conf.matrix.inbox, room: conf.matrix.room, formId: id }) : null;
    if (!server || (account && isSealed(account.secret))) continue;
    try {
      tally(await collectForm({ server, id, privateKey: conf.key.priv, table, conf, keep: async (row, item, reply) => {
        const event = answerEvent(id, conf, item, reply); if (event) space.append('auto-event+', event);   // first: the one most likely to refuse what was sent
        for (const f of row.files) await keepFile(space, table.ws, f.name, f.type, f.bytes);
        space.append('row+', { tb, id: row.id, v: row.v });
      }, saved: () => saved(space) }));
    } catch (e) { out.errors.push(`form ${table.name}: ${e.message || e}`); }
  }
  const bound = new Set(forms.map((f) => f.id));
  for (const account of inboxes) {
    if (isSealed(account.secret)) continue;
    try { tally(await takeArrivals(space, account, bound, fetcher, runsEvery)); } catch (e) { out.errors.push(`inbox at ${account.server}: ${e.message || e}`); }
  }
  return out;
}
