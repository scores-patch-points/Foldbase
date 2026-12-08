// source-airtable.mjs: one Airtable base as a source for ingest.mjs: its tables, every record of each, and its attachments.
// The token (a personal access token with schema.bases:read and data.records:read) is only ever sent to Airtable's API address, never to the addresses
// attachments are downloaded from, and is never written anywhere. Airtable allows 5 requests a second to a base, and says to wait 30 seconds after a 429.
// Their attachment addresses stop working 2 hours after they are given, so files are fetched during the same run. Docs: https://airtable.com/developers/web/api
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function airtable({ token, base, name, api = 'https://api.airtable.com', fetcher = (...a) => fetch(...a), everyMs = 210, waitMs = 30_000, tries = 5 }) {
  if (!token) throw new Error('an Airtable token is needed');
  if (!base) throw new Error('which base? (its id starts with "app")');
  let next = 0;
  async function call(pathname) {
    for (let n = 1; ; n++) {
      const wait = next - Date.now(); if (wait > 0) await pause(wait);
      next = Date.now() + everyMs;
      const r = await fetcher(`${api}${pathname}`, { headers: { authorization: `Bearer ${token}` } });
      if (r.ok) return r.text();
      if ((r.status === 429 || r.status >= 500) && n < tries) { await pause(r.status === 429 ? waitMs : everyMs * 2 ** n); continue; }
      const why = r.status === 401 ? 'the token was refused' : r.status === 403 ? 'the token may not read this (it needs schema.bases:read and data.records:read for the base)' : `error ${r.status}`;
      throw new Error(`Airtable: ${why}`);
    }
  }
  return {
    kind: 'airtable', id: base, name: name || `Airtable ${base}`,
    async datasets() {
      const schema = await call(`/v0/meta/bases/${base}/tables`);
      const out = [];
      for (const t of JSON.parse(schema).tables) {
        const raw = [JSON.stringify({ table: t })], records = [], seen = new Set();
        let offset = '';
        do {
          const text = await call(`/v0/${base}/${t.id}?pageSize=100&returnFieldsByFieldId=true${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`), page = JSON.parse(text);
          raw.push(text);
          for (const r of page.records) if (!seen.has(r.id)) { seen.add(r.id); records.push({ id: r.id, values: r.fields }); }
          if (page.offset && page.offset === offset) throw new Error('Airtable: the same page was given twice');
          offset = page.offset || '';
        } while (offset);
        out.push({ id: t.id, name: t.name, primary: t.primaryFieldId, fields: t.fields.map((f) => ({ id: f.id, name: f.name, type: f.type })), records, raw });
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
