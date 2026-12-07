// A pretend Google for gas/foldbase.gs: just the services the script calls. Runs the real script file.
import fs from 'node:fs';
import vm from 'node:vm';

export function pretendGoogle() {
  const props = new Map(), files = [];
  // Drive's advanced service (v3), the only way to Drive the script may use: DriveApp would need the broad permission
  const Files = {
    create: (meta, blob) => { const f = { id: `id${files.length}`, name: meta.name, parents: meta.parents || [], mimeType: meta.mimeType, text: blob ? blob.text : '', trashed: false }; files.push(f); return { id: f.id }; },
    get: (id, o = {}) => { const f = files.find((x) => x.id === id); if (!f) throw new Error('File not found'); return o.alt === 'media' ? f.text : { trashed: f.trashed }; },
    update: (meta, id) => Object.assign(files.find((x) => x.id === id), meta),
    list: ({ q }) => {
      const parent = /'([^']+)' in parents/.exec(q)?.[1], name = /name = '((?:\\'|[^'])*)'/.exec(q)?.[1]?.replaceAll("\\'", "'");
      return { files: files.filter((f) => !f.trashed && f.parents.includes(parent) && (name === undefined || f.name === name)).map((f) => ({ id: f.id, name: f.name })) };
    },
  };
  const sandbox = {
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    Drive: { Files },
    Utilities: { newBlob: (text, type, name) => ({ text, type, name, getDataAsString: () => text }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../gas/foldbase.gs', import.meta.url), 'utf8'), sandbox);
  const run = (body) => sandbox.doPost({ postData: { contents: body } }).text;
  return { run, files, folders: () => files.filter((f) => f.mimeType === 'application/vnd.google-apps.folder'), fetcher: async (url, init) => new Response(run(init.body)) };
}
