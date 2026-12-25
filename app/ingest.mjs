// ingest.mjs: bring a whole dataset from another service into a space, and check that all of it arrived. A SOURCE says what there is; this writes it.
//
//   source = { kind, id, name, datasets() -> [{ id, name, primary, fields: [{ id, name, type }], records: [{ id, values: { fieldId: value } }], raw: [text] }], download(file) -> bytes }
//   const report = await ingest(space, source);          // run again later: only what changed is appended
//
// Nothing is thrown away: what the service answered is kept word for word as a file beside the tables, whatever the tables make of it. A row's id is the
// record's id at the source, so a second run changes cells and adds rows and never makes a second copy. A record gone from the source is marked, not
// erased: the log is only added to. At the end every record and every value is read back from the space and compared; `report.missing` names any that
// differ, and the caller must treat a report with anything in it as a failed ingest.
import { materialize } from './relational.mjs';
import { sha } from './engine.mjs';

const BATCH = 500, GONE = 'removed-at-source';   // typed gap: a hand-set number of rows per entry
const te = new TextEncoder();
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// what the source calls a field's type -> what a table here calls it
const TYPES = {
  singleLineText: 'text', multilineText: 'longtext', richText: 'longtext', email: 'email', url: 'url', phoneNumber: 'phone', number: 'number', currency: 'currency', percent: 'percent',
  rating: 'rating', checkbox: 'checkbox', singleSelect: 'single', multipleSelects: 'multi', date: 'date', dateTime: 'datetime', duration: 'duration', multipleRecordLinks: 'link',
  multipleAttachments: 'attach', formula: 'formula', rollup: 'rollup', multipleLookupValues: 'lookup', autoNumber: 'auto', createdTime: 'created', lastModifiedTime: 'datetime', count: 'number',
  text: 'text', longtext: 'longtext', json: 'longtext',
};
/** one value as words or a number: people and codes by what they say, anything else exactly as it came */
export function plain(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(plain).join(', ');
  if (typeof v.email === 'string') return v.name ? `${v.name} <${v.email}>` : v.email;
  if (typeof v.text === 'string') return v.text;
  if (typeof v.url === 'string' && typeof v.label === 'string') return `${v.label}: ${v.url}`;
  return JSON.stringify(v);
}

/** how one field's answer from the source reads in a cell here (attachments apart, which need their files); undefined: no value */
export function cellValue(f, raw, named) {
  if (raw === undefined || raw === null) return undefined;
  if (f.type === 'multipleRecordLinks') return raw.map((x) => named.get(typeof x === 'string' ? x : x.id) || (typeof x === 'string' ? x : x.id)).join(', ');
  if (f.type === 'checkbox' || typeof raw === 'number') return raw;
  return plain(raw);
}
/** linked records are shown by the other record's own name: id -> name */
export const names = (sets) => { const m = new Map(); for (const d of sets) for (const r of d.records) m.set(r.id, String(plain(r.values[d.primary]) ?? r.id)); return m; };

// `perRow`: one `row+` entry a record instead of batches, so that a row can be deleted and restored here like any other (what writing back needs).
// `from` marks what came from the source, so that a later reader can tell it from a person's own change. `sets`: what the source said, if already asked.
export async function ingest(space, source, { log = () => {}, perRow = false, sets = null } = {}) {
  sets ||= await source.datasets(); const ws = `src-${source.kind}-${source.id}`;
  const report = { source: source.name, datasets: [], files: 0, fileBytes: 0, appended: 0, missing: [], kept: [] };
  const put = (op, body) => { space.append(op, body); report.appended++; };
  const view = () => space.view();
  if (!view().some((e) => e.op === 'ws+' && e.body.id === ws)) put('ws+', { id: ws, name: source.name });
  const named = names(sets);

  const filed = new Map(view().filter((e) => e.op === 'file+' && e.body.src).map((e) => [e.body.src, e.body.hash]));
  const keepFile = (bytes, name, type, src) => {
    const hash = sha(bytes);
    if (filed.get(src) !== hash) { space.blobs.put(hash, bytes, type, { again: true }); put('file+', { ws, hash, name, size: bytes.length, type, src }); filed.set(src, hash); }
    return hash;
  };

  for (const d of sets) {
    const tb = `${ws}-${d.id}`;
    // the source's own answers, word for word: a new copy only when the records changed (a service may give a file a new address each time)
    const what = sha(te.encode(JSON.stringify([d.fields, d.records], (k, v) => (k === 'url' || k === 'thumbnails' ? undefined : v)))).slice(0, 16), kept = `${tb}:answers:${what}`;
    if (!filed.has(kept)) keepFile(te.encode(d.raw.join('\n')), `${d.name}.source.jsonl`, 'application/x-ndjson', kept);

    // attachments first, so a cell can name the file
    const files = new Map();   // attachment id -> hash
    for (const r of d.records) for (const f of d.fields) {
      if (f.type !== 'multipleAttachments') continue;
      for (const a of r.values[f.id] || []) {
        const src = `${source.kind}:attachment:${a.id}`;
        if (filed.has(src)) { files.set(a.id, filed.get(src)); continue; }
        try {
          const bytes = await source.download(a);
          if (Number.isFinite(a.size) && bytes.length !== a.size) throw new Error(`got ${bytes.length} bytes of ${a.size}`);
          files.set(a.id, keepFile(bytes, a.filename || a.id, a.type || 'application/octet-stream', src)); report.files++; report.fileBytes += bytes.length;
        } catch (e) { report.missing.push({ dataset: d.name, record: r.id, field: f.name, why: `the file ${a.filename || a.id}: ${e.message}` }); }
      }
    }

    // what each record should read as here
    const columns = [], want = new Map();
    for (const f of d.fields) {
      columns.push({ id: f.id, name: f.name, type: TYPES[f.type] || 'longtext' });
      if (f.type === 'multipleAttachments') columns.push({ id: `${f.id}-all`, name: `${f.name} (all files)`, type: 'longtext' });
    }
    for (const r of d.records) {
      const v = {};
      for (const f of d.fields) {
        const raw = r.values[f.id];
        if (raw === undefined || raw === null) continue;
        if (f.type === 'multipleAttachments') { v[f.id] = files.get(raw[0] && raw[0].id) || ''; v[`${f.id}-all`] = raw.map((a) => `${a.filename || a.id} ${files.get(a.id) || '(not fetched)'}`).join('\n'); }
        else v[f.id] = cellValue(f, raw, named);
      }
      want.set(r.id, v);
    }

    // write only the difference from what is already here
    let table = materialize(view()).tables.find((t) => t.id === tb);
    if (!table) put('tb+', { id: tb, ws, name: d.name });
    const have = new Set((table ? table.columns : []).map((c) => c.id));
    for (const c of columns) if (!have.has(c.id)) put('fld+', { tb, id: c.id, n: c.name, t: c.type });
    const held = new Map((table ? table.rows : []).map((r) => [r.id, r.v]));
    // a cell a person changed here since it came in is theirs to send or drop: a second run does not write over it
    const mine = new Set();
    for (const e of view()) if (e.op === 'cell=' && e.body.tb === tb) { const k = `${e.body.rid}\n${e.body.fid}`; if (e.body.from) mine.delete(k); else mine.add(k); }
    const fresh = [];
    for (const [id, v] of want) {
      const old = held.get(id);
      if (!old) { fresh.push({ id, v }); continue; }
      for (const c of columns) if (!same(old[c.id], v[c.id])) {
        if (mine.has(`${id}\n${c.id}`)) { report.kept.push({ dataset: d.name, record: id, field: c.name }); delete v[c.id]; continue; }
        put('cell=', { tb, rid: id, fid: c.id, v: v[c.id] ?? null, from: source.kind });
      }
      if (old[GONE]) put('cell=', { tb, rid: id, fid: GONE, v: null, from: source.kind });
    }
    if (perRow) for (const r of fresh) put('row+', { tb, id: r.id, v: r.v, from: source.kind });
    else for (let i = 0; i < fresh.length; i += BATCH) put('rows+', { tb, rows: fresh.slice(i, i + BATCH), src: { name: source.name }, from: source.kind });
    const gone = [...held].filter(([id, v]) => !want.has(id) && !v[GONE]);
    if (gone.length) {
      if (!have.has(GONE)) put('fld+', { tb, id: GONE, n: 'Removed at source', t: 'date' });
      for (const [id] of gone) put('cell=', { tb, rid: id, fid: GONE, v: new Date().toISOString().slice(0, 10), from: source.kind });
    }

    // read it all back and compare
    table = materialize(view()).tables.find((t) => t.id === tb);
    const rows = new Map((table ? table.rows : []).map((r) => [r.id, r.v]));
    const names = new Set((table ? table.columns : []).map((c) => c.id));
    for (const c of columns) if (!names.has(c.id)) report.missing.push({ dataset: d.name, field: c.name, why: 'the column is not there' });
    let values = 0;
    for (const [id, v] of want) {
      const got = rows.get(id);
      if (!got) { report.missing.push({ dataset: d.name, record: id, why: 'the record is not there' }); continue; }
      for (const [field, value] of Object.entries(v)) { values++; if (!same(got[field], value)) report.missing.push({ dataset: d.name, record: id, field, why: 'the value differs' }); }
    }
    report.datasets.push({ name: d.name, records: d.records.length, fields: d.fields.length, values, added: fresh.length, removed: gone.length });
    log(`${d.name}: ${d.records.length} records, ${values} values checked`);
  }
  await space.blobs.settled();
  return report;
}
