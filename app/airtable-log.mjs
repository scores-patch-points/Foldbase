// airtable-log.mjs: a change log table in the Airtable base: who changed what, when they changed it (perhaps offline) and when it was sent, the field, and how a
// disagreement was settled. It is written after the real changes, never instead of them: whatever stops it (no right to make a table, a full base, a spent
// month of API calls) leaves the unlogged rows here for next time. Each row has a `Change id` and is written by upsert on it, so sending again adds nothing.
//
// EVERYONE WHO CAN READ THE BASE CAN READ THIS TABLE, and the API does not say which tables or fields some people are kept out of. So a row carries no value and
// no record name unless the person said, for that table, that everyone with the base may see them (`values`, a list of table ids; empty unless chosen).
import { LOG_TABLE } from './airtable-sync.mjs';

export const LOG_FIELDS = ['Change id', 'Who', 'Edited at', 'Sent at', 'Table', 'Record', 'Field', 'Old value', 'New value', 'Settled'];
// Airtable's plans as its support pages gave them on 2026-12-23: Free 1,000 records a base and 1,000 API calls a month a workspace; Team 50,000 and 100,000.
// The API does not say which plan a base is on, so the smallest is assumed unless the person says otherwise.
export const FREE = { records: 1000, calls: 1000 };
const STOP = 0.9, WARN = 0.75;   // the last tenth is left for the person's own records and changes

export const isLogTable = (d) => d.name === LOG_TABLE && LOG_FIELDS.every((n) => d.fields.some((f) => f.name === n));
const queueTb = (base) => `airtable-log-${base}`;
function queued(space, base) {
  const m = new Map();
  for (const e of space.view()) if (e.op === 'cell=' && e.body.tb === queueTb(base)) { if (e.body.v) m.set(e.body.rid, e.body.v); else m.delete(e.body.rid); }
  return m;
}
export const unlogged = (space, base) => [...queued(space, base).values()].filter((r) => r.sentAt).length;
const month = (t) => new Date(t).toISOString().slice(0, 7);

/** hooks for apply(): each write is noted before it is made and marked once it is known to have arrived; finish() then sends what is noted to Airtable */
export function changeLog(space, base, { who, values = [], schema = {}, limits = FREE, usage = {}, now = () => Date.now() } = {}) {
  const put = (id, v) => space.append('cell=', { tb: queueTb(base), rid: id, fid: 'entry', v });
  const text = (v) => (v === null || v === undefined ? '' : String(v)).slice(0, 2000);
  // a value may be written only for a table that was chosen; a link's value names records of another table, which must be chosen too
  const shown = (table, field) => { if (!values.includes(table)) return false; const f = ((schema[table] || {}).fields || []).find((x) => x.id === field); return !f || f.type !== 'multipleRecordLinks' || values.includes(f.options && f.options.linkedTableId); };
  const rowFor = (s, extra) => {
    const open = shown(s.table, s.field);
    return { user: who, editedAt: new Date(s.at || now()).toISOString(), table: s.tableName, record: s.record || '', field: s.kind === 'create' ? '(new record)' : s.kind === 'delete' ? '(deleted)' : s.fieldName,
      old: open && s.kind === 'update' ? text(s.from) : '', new: open ? (s.kind === 'create' ? text(JSON.stringify(Object.fromEntries(Object.entries(s.values).filter(([fid]) => shown(s.table, fid)).map(([fid, v]) => [(((schema[s.table] || {}).fields || []).find((f) => f.id === fid) || {}).name || fid, v])))) : s.kind === 'update' ? text(s.to) : '') : '',
      settled: s.settled || '', sentAt: null, ...extra };
  };
  const key = (s) => `${s.id}${s.field ? `:${s.field}` : ''}`;
  return {
    before(s) { if (s.id) put(key(s), rowFor(s)); },
    after(s, record) { const r = queued(space, base).get(key(s)); if (r) put(key(s), { ...r, record: (record && record.id) || r.record, sentAt: new Date(now()).toISOString() }); },
    /** changes found already in Airtable: the answer to their write was lost */
    arrived(ids) { if (!ids.length) return; for (const [k, r] of queued(space, base)) if (!r.sentAt && ids.some((id) => k === id || k.startsWith(`${id}:`))) put(k, { ...r, sentAt: new Date(now()).toISOString() }); },
    refused(s) { put(key(s), null); },
    /** a disagreement settled without a write (Airtable's value was kept, or it was left to a colleague) */
    decided(c, how) { if (c.id) put(`${c.id}:${c.field || ''}:settled`, rowFor({ ...c, kind: 'update', from: c.was, to: c.airtable }, { settled: how, sentAt: new Date(now()).toISOString() })); },
    /** send the noted rows -> { written, kept, note } ('' note: nothing to say) */
    async finish(client, all) {
      const rows = [...queued(space, base)].filter(([, r]) => r.sentAt), kept = (why) => ({ written: 0, kept: rows.length, note: `${why} ${rows.length} change log row${rows.length === 1 ? ' is' : 's are'} kept here.` });
      if (!rows.length) return { written: 0, kept: 0, note: '' };
      const records = all.reduce((n, d) => n + d.records.length, 0), calls = (usage[month(now())] || 0) + client.calls();
      if (calls > limits.calls * STOP) return kept(`The change log was not written: this device has made ${calls} of the ${limits.calls} API calls a month it assumes, and the rest are left for your changes.`);
      let table = all.find(isLogTable);
      if (!table && all.some((d) => d.name === LOG_TABLE)) return kept(`The base already has a table named “${LOG_TABLE}” that is not this one, so nothing was logged.`);
      const room = Math.floor(limits.records * STOP) - records;
      if (room <= 0) return kept(`The change log was not written: the base has ${records} records and ${limits.records} is the most assumed for its plan.`);
      let written = 0;
      try {
        if (!table) {
          const made = await client.makeTable({ name: LOG_TABLE, description: 'Written by Foldbase: who changed what, and when. Everyone who can read this base can read it.',
            fields: LOG_FIELDS.map((name) => ({ name, type: name === 'Old value' || name === 'New value' ? 'multilineText' : 'singleLineText' })) });
          table = { id: made.id, fields: made.fields };
        }
        const id = Object.fromEntries(table.fields.map((f) => [f.name, f.id]));
        const out = rows.slice(0, room);
        for (let i = 0; i < out.length; i += 10) {
          const some = out.slice(i, i + 10);
          await client.upsert(table.id, some.map(([k, r]) => ({ fields: Object.fromEntries([['Change id', k], ['Who', r.user], ['Edited at', r.editedAt], ['Sent at', r.sentAt], ['Table', r.table], ['Record', r.record], ['Field', r.field], ['Old value', r.old], ['New value', r.new], ['Settled', r.settled]].map(([n, v]) => [id[n], v])) })), id['Change id']);
          for (const [k] of some) put(k, null);
          written += some.length;
        }
      } catch (e) {
        const left = rows.length - written;
        return { written, kept: left, note: `${e.status === 403 && !table ? 'The change log was skipped: making its table needs a token with schema.bases:write and creator access to the base.' : `The change log could not be written (${e.message}).`} ${left} row${left === 1 ? ' is' : 's are'} kept here.` };
      }
      const left = rows.length - written;
      return { written, kept: left, note: left ? `The base is nearly full: ${left} change log rows are kept here.` : records + written > limits.records * WARN ? `The base has about ${records + written} of ${limits.records} records assumed for its plan.` : calls > limits.calls * WARN ? `About ${calls} of ${limits.calls} assumed API calls used this month by this device.` : '' };
    },
  };
}
