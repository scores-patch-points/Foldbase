'use strict';
// The desktop app's extensions: unpacked folders the person points at, loaded into Chromium on every start.
// Chromium (and so Electron) runs only a subset of the extension platform: action popups and content scripts
// work; store installation, webstore billing and several chrome.* namespaces do not exist here. What cannot
// load says why in the Extensions panel instead of failing quietly. Removing one takes effect on restart:
// Chromium offers no unload for a loaded extension.
function createExtensions({ fs, path, dir, load }) {
  let last = [];
  const file = path.join(dir, 'extensions.json');
  const read = () => {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { extensions: [] }; }
    return raw && Array.isArray(raw.extensions) ? raw : { extensions: [] };
  };
  const write = (extensions) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ extensions }, null, 2)); };
  const manifestOf = (folder) => {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')); } catch { return null; }
    return m && (m.name || m.short_name) ? { name: m.name || m.short_name, version: m.version || '' } : null;
  };

  return {
    manifestOf,
    /** every known folder, newest last */
    list: () => read().extensions.filter((e) => e && e.folder).map((e) => ({ folder: e.folder, name: e.name || e.folder, version: e.version || '' })),
    /** point at an unpacked extension folder: it must hold a manifest. Loading is tried at once so a broken one
        says so right away — and it stays listed as broken, so the panel names what will not load on restart either. */
    add: async (folder) => {
      const f = String(folder || '');
      if (!f) throw new Error('choose the extension’s folder');
      const m = manifestOf(f);
      if (!m) throw new Error('that folder holds no extension (no manifest.json with a name)');
      const known = read().extensions.filter((e) => e.folder !== f);
      try {
        const loaded = await load(f);
        known.push({ folder: f, name: (loaded && loaded.name) || m.name, version: (loaded && loaded.version) || m.version, addedAt: new Date().toISOString() });
        write(known);
        last = last.filter((e) => e.folder !== f).concat([{ folder: f, name: (loaded && loaded.name) || m.name, version: (loaded && loaded.version) || m.version, ok: true }]);
        return { folder: f, name: m.name, version: m.version };
      } catch (err) {
        known.push({ folder: f, name: m.name, version: m.version || '', addedAt: new Date().toISOString() });
        write(known);
        last = last.filter((e) => e.folder !== f).concat([{ folder: f, name: m.name, version: m.version || '', ok: false, error: (err && err.message) || String(err) }]);
        throw err;
      }
    },
    /** forget a folder. Chromium keeps the loaded one until the app restarts. */
    remove: (folder) => {
      const known = read().extensions.filter((e) => e.folder !== folder);
      const dropped = known.length !== read().extensions.length;
      write(known);
      return dropped;
    },
    /** load every known folder at startup; each answers for itself so one broken extension stops no other */
    start: async () => {
      const out = [];
      for (const e of read().extensions) {
        try {
          const loaded = await load(e.folder);
          out.push({ folder: e.folder, name: (loaded && loaded.name) || e.name, version: (loaded && loaded.version) || e.version, ok: true });
        } catch (err) { out.push({ folder: e.folder, name: e.name || e.folder, version: e.version || '', ok: false, error: (err && err.message) || String(err) }); }
      }
      last = out;
      return out;
    },
    /** what the last start (or add) found: a broken extension says why instead of failing quietly */
    status: () => last,
  };
}

module.exports = { createExtensions };
