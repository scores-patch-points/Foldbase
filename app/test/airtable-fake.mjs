// A stand-in for Airtable's Web API, as its documentation describes it (read 2026-12-23): whoami, bases with a permission level per token, schema, records
// 100 a page, create / update / upsert / delete of at most 10, 429, computed fields refused, a level that may not write refused. It counts every call.
import http from 'node:http';

const COMPUTED = new Set(['formula', 'rollup', 'count', 'autoNumber', 'createdTime', 'lastModifiedTime', 'multipleLookupValues']);
export const sample = () => [
  { id: 'tblJobs', name: 'Jobs', primaryFieldId: 'fldName', fields: [
    { id: 'fldName', name: 'Job', type: 'singleLineText' },
    { id: 'fldStatus', name: 'Status', type: 'singleSelect', options: { choices: [{ name: 'To do' }, { name: 'Doing' }, { name: 'Done' }] } },
    { id: 'fldHours', name: 'Hours', type: 'number' },
    { id: 'fldNotes', name: 'Notes', type: 'multilineText' },
    { id: 'fldClient', name: 'Client', type: 'multipleRecordLinks', options: { linkedTableId: 'tblClients' } },
    { id: 'fldCost', name: 'Cost', type: 'formula' },
  ] },
  { id: 'tblClients', name: 'Clients', primaryFieldId: 'fldClientName', fields: [{ id: 'fldClientName', name: 'Name', type: 'singleLineText' }] },
];
const sampleRecords = () => ({
  tblClients: [['recAcme0000000001', { fldClientName: 'Acme' }], ['recBeta0000000001', { fldClientName: 'Beta, Inc' }]],
  tblJobs: [['recJob00000000001', { fldName: 'Fix roof', fldStatus: 'To do', fldHours: 3, fldClient: ['recAcme0000000001'] }], ['recJob00000000002', { fldName: 'Paint hall', fldStatus: 'Doing', fldHours: 5, fldNotes: 'two coats' }], ['recJob00000000003', { fldName: 'Order timber', fldStatus: 'To do' }]],
});

export async function fakeAirtable({ base = 'appFake', tokens = { 'pat-editor': { user: 'usrEditor', email: 'ana@example.com', level: 'edit' } }, tables = sample(), records = sampleRecords(), port = 0, schemaWrite = true } = {}) {
  const data = new Map(tables.map((t) => [t.id, new Map((records[t.id] || []).map(([id, fields]) => [id, { id, createdTime: '2026-01-01T00:00:00.000Z', fields }]))]));
  const state = { tables, data, tokens, calls: [], fail: [], monthly: Infinity, n: 0 };
  const read = (t, r) => ({ id: r.id, createdTime: r.createdTime, fields: Object.fromEntries(Object.entries({ ...r.fields, ...(t.fields.some((f) => f.id === 'fldCost') && typeof r.fields.fldHours === 'number' ? { fldCost: r.fields.fldHours * 40 } : {}) }).filter(([, v]) => v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length))) });
  const bad = (t, fields) => {
    for (const [k, v] of Object.entries(fields)) {
      const f = t.fields.find((x) => x.id === k);
      if (!f) return 'UNKNOWN_FIELD_NAME';
      if (COMPUTED.has(f.type)) return 'INVALID_VALUE_FOR_COLUMN';
      if (f.type === 'singleSelect' && v !== null && !f.options.choices.some((c) => c.name === v)) return 'INVALID_MULTIPLE_CHOICE_OPTIONS';
      if (f.type === 'number' && v !== null && typeof v !== 'number') return 'INVALID_VALUE_FOR_COLUMN';
      if (f.type === 'multipleRecordLinks' && v.some((id) => !data.get(f.options.linkedTableId).has(id))) return 'ROW_DOES_NOT_EXIST';
    }
    return null;
  };
  const handle = (method, url, auth, body) => {
    const u = new URL(url, 'http://x'), who = state.tokens[String(auth || '').slice(7)];
    state.calls.push({ method, path: u.pathname, body, token: String(auth || '').slice(7) });
    const err = (code, type) => [code, { error: { type } }];
    if (!who) return err(401, 'AUTHENTICATION_REQUIRED');
    const f = state.fail.findIndex((x) => x.method === method && (!x.path || x.path.test(u.pathname)));
    if (f >= 0) { const x = state.fail.splice(f, 1)[0]; if (x.after) x.after(); return x.drop ? [0] : err(x.status, x.type); }
    if (state.calls.length > state.monthly) return [429, { errors: [{ error: 'PUBLIC_API_BILLING_LIMIT_EXCEEDED', message: 'API billing plan limit exceeded.' }] }];
    if (u.pathname === '/v0/meta/whoami') return [200, { id: who.user, email: who.email }];
    if (u.pathname === '/v0/meta/bases') return [200, { bases: who.level === 'none' ? [] : [{ id: base, name: 'Site jobs', permissionLevel: who.level }] }];
    if (who.level === 'none') return err(403, 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND');
    const writes = who.level === 'edit' || who.level === 'create';
    if (u.pathname === `/v0/meta/bases/${base}/tables`) {
      if (method === 'GET') return [200, { tables: state.tables }];
      if (!schemaWrite || who.level !== 'create') return err(403, 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND');
      const t = { id: `tblNew${++state.n}`, name: body.name, description: body.description, fields: body.fields.map((x, i) => ({ id: `fldNew${state.n}_${i}`, ...x })) };
      t.primaryFieldId = t.fields[0].id; state.tables.push(t); data.set(t.id, new Map()); return [200, t];
    }
    const t = state.tables.find((x) => x.id === u.pathname.split('/')[3] || x.name === decodeURIComponent(u.pathname.split('/')[3] || ''));
    if (!u.pathname.startsWith(`/v0/${base}/`) || !t) return err(404, 'NOT_FOUND');
    const rows = data.get(t.id), fresh = () => `recNew${String(++state.n).padStart(11, '0')}`;
    if (method === 'GET') {
      const from = Number(u.searchParams.get('offset') || 0), all = [...rows.values()];
      return [200, { records: all.slice(from, from + 100).map((r) => read(t, r)), ...(from + 100 < all.length ? { offset: String(from + 100) } : {}) }];
    }
    if (!writes) return err(403, 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND');
    if (method === 'DELETE') {
      const ids = u.searchParams.getAll('records[]');
      if (ids.length > 10 || ids.some((id) => !rows.has(id))) return err(422, 'INVALID_RECORDS');
      for (const id of ids) rows.delete(id);
      return [200, { records: ids.map((id) => ({ id, deleted: true })) }];
    }
    if (!body.records || body.records.length > 10) return err(422, 'INVALID_RECORDS');
    for (const r of body.records) { const why = bad(t, r.fields); if (why) return err(422, why); if (r.id && !rows.has(r.id)) return err(404, 'ROW_DOES_NOT_EXIST'); }
    const out = body.records.map((r) => {
      let id = r.id;
      if (body.performUpsert && !id) { const on = body.performUpsert.fieldsToMergeOn[0]; const key = t.fields.find((x) => x.id === on || x.name === on).id; id = [...rows.values()].find((x) => x.fields[key] === r.fields[key])?.id; }
      if (method === 'POST' || !id) { id = fresh(); rows.set(id, { id, createdTime: new Date().toISOString(), fields: {} }); }
      Object.assign(rows.get(id).fields, r.fields);
      return read(t, rows.get(id));
    });
    return [200, { records: out }];
  };
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => {
      if (state.down) return req.socket.destroy();   // the internet is out
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-allow-headers': 'authorization,content-type' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      const [code, out] = handle(req.method, req.url, req.headers.authorization, text ? JSON.parse(text) : null);
      if (!code) return req.socket.destroy();   // the answer is lost
      res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.record = (table, id) => data.get(table).get(id)?.fields;
  state.writes = () => state.calls.filter((c) => c.method !== 'GET');
  state.close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  return state;
}
