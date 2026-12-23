// source-airtable.mjs: one Airtable base as a source for ingest.mjs: its tables, every record of each, and its attachments.
// The token (a personal access token with schema.bases:read and data.records:read) is only ever sent to Airtable's API address, never to the addresses
// attachments are downloaded from, and is never written anywhere. Airtable allows 5 requests a second to a base, and says to wait 30 seconds after a 429.
// Their attachment addresses stop working 2 hours after they are given, so files are fetched during the same run. Docs: https://airtable.com/developers/web/api
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function airtable({ token, base, name, api = 'https://api.airtable.com', fetcher = (...a) => fetch(...a), everyMs = 210, waitMs = 30_000, tries = 5 }) {
  if (!token) throw new Error('an Airtable token is needed');
  if (!base || !/^[A-Za-z0-9]+$/.test(base)) throw new Error('which base? (its id starts with "app")');   // regex-ok: an id
  let next = 0;
  // `again`: whether a request whose answer may have been lost can be sent a second time. A plain create cannot (it would make a second record).
  async function call(pathname, { method = 'GET', body, again = true } = {}) {
    for (let n = 1; ; n++) {
      const wait = next - Date.now(); if (wait > 0) await pause(wait);
      next = Date.now() + everyMs;
      api_.calls++;
      const r = await fetcher(`${api}${pathname}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (r.ok) return r.text();
      let type = ''; try { const j = JSON.parse(await r.text()), e = j.error || (j.errors && j.errors[0] && j.errors[0].error); type = typeof e === 'string' ? e : (e && e.type) || ''; } catch (e) { /* no body */ }
      if (!/^[A-Z_]{1,60}$/.test(type)) type = '';   // regex-ok: an error code
      // the workspace's month of API calls is used up: asking again cannot help
      if (type === 'PUBLIC_API_BILLING_LIMIT_EXCEEDED') throw Object.assign(new Error('Airtable: this workspace has used all its API calls for the month. Nothing can be read or sent until the count resets or the plan changes'), { status: r.status, type });
      // a 429 was not acted on, so it is safe to send again whatever it was
      if ((r.status === 429 || (r.status >= 500 && again)) && n < tries) { await pause(r.status === 429 ? waitMs : everyMs * 2 ** n); continue; }
      const why = r.status === 401 ? 'the token was refused' : r.status === 403 ? `the token may not ${method === 'GET' ? 'read' : 'write'} this${type ? ` (${type})` : ''}: it needs schema.bases:read and data.records:read (and data.records:write to send changes) for this base`
        : r.status === 429 ? 'too many requests (if this goes on, the workspace may have used its monthly API allowance)' : `error ${r.status}${type ? ` ${type}` : ''}`;
      throw Object.assign(new Error(`Airtable: ${why}`), { status: r.status, type });
    }
  }
  const api_ = { calls: 0 };
  const write = async (table, method, body, opts) => JSON.parse(await call(`/v0/${base}/${table}`, { method, body: { ...body, returnFieldsByFieldId: true }, ...opts })).records;
  return {
    kind: 'airtable', id: base, name: name || `Airtable ${base}`,
    calls: () => api_.calls,
    /** at most 10 at a time, Airtable's limit for one write request */
    update: (table, records) => write(table, 'PATCH', { records }),
    create: (table, records) => write(table, 'POST', { records }, { again: false }),
    /** create unless a record already has this value in `mergeOn`: safe to send again */
    upsert: (table, records, mergeOn) => write(table, 'PATCH', { records, performUpsert: { fieldsToMergeOn: [mergeOn] } }),
    async remove(table, ids) { return JSON.parse(await call(`/v0/${base}/${table}?${ids.map((id) => `records[]=${encodeURIComponent(id)}`).join('&')}`, { method: 'DELETE' })).records; },
    async makeTable(spec) { return JSON.parse(await call(`/v0/meta/bases/${base}/tables`, { method: 'POST', body: spec, again: false })); },
    /** who this token belongs to, and what it may do with this base: { user, email, level, baseName } (level 'none' when the base is not among its bases) */
    async access() {
      const who = JSON.parse(await call('/v0/meta/whoami'));
      let found = null, offset = '';
      do { const page = JSON.parse(await call(`/v0/meta/bases${offset ? `?offset=${encodeURIComponent(offset)}` : ''}`)); found = page.bases.find((b) => b.id === base) || found; offset = found ? '' : page.offset || ''; } while (offset);
      return { user: who.id, email: who.email || '', level: found ? found.permissionLevel : 'none', baseName: found ? found.name : '' };
    },
    async whoami() { const w = JSON.parse(await call('/v0/meta/whoami')); return { user: w.id, email: w.email || '' }; },
    /** every base this token is given, with its level: [{ id, name, permissionLevel }] */
    async bases() {
      const out = []; let offset = '';
      do { const page = JSON.parse(await call(`/v0/meta/bases${offset ? `?offset=${encodeURIComponent(offset)}` : ''}`)); out.push(...page.bases); offset = page.offset || ''; } while (offset);
      return out;
    },
    /** the base's tables; `skip(table)` leaves one unread */
    async datasets({ skip = () => false } = {}) {
      const schema = await call(`/v0/meta/bases/${base}/tables`);
      const out = [];
      for (const t of JSON.parse(schema).tables) {
        if (skip(t)) continue;
        const raw = [JSON.stringify({ table: t })], records = [], seen = new Set();
        let offset = '';
        do {
          const text = await call(`/v0/${base}/${t.id}?pageSize=100&returnFieldsByFieldId=true${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`), page = JSON.parse(text);
          raw.push(text);
          for (const r of page.records) if (!seen.has(r.id)) { seen.add(r.id); records.push({ id: r.id, values: r.fields, createdTime: r.createdTime }); }
          if (page.offset && page.offset === offset) throw new Error('Airtable: the same page was given twice');
          offset = page.offset || '';
        } while (offset);
        out.push({ id: t.id, name: t.name, primary: t.primaryFieldId, fields: t.fields.map((f) => ({ id: f.id, name: f.name, type: f.type, ...(f.options ? { options: f.options } : {}) })), records, raw });
      }
      return out;
    },
    async download(attachment) {
      const r = await fetcher(attachment.url);
      if (!r.ok) throw new Error(`the download answered ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
  };
}
