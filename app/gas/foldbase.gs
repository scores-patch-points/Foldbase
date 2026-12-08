// Foldbase storage: a folder in YOUR Google Drive that your Foldbase can put locked files into. You are the only owner; nobody else runs this.
// Its only permission (see appsscript.json) is "files this app creates": Google itself stops it from seeing anything else in your Drive.
// What arrives is already encrypted. It is kept as text (base64) so it comes back exactly as it went in.
// The first Foldbase to connect gives it a secret; after that it answers nothing without that secret. To start over, delete the project.

function doGet() {
  return ContentService.createTextOutput('This is your Foldbase storage. It only answers your Foldbase.');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var q = JSON.parse(e.postData.contents), props = PropertiesService.getScriptProperties(), key = props.getProperty('key');
    if (!key && q.op === 'pair' && typeof q.key === 'string' && q.key.length >= 40) { props.setProperty('key', q.key); key = q.key; }
    if (!key || q.key !== key) return reply({ ok: false, error: 'refused' });
    if (q.op === 'pair') return reply({ ok: true });
    var folder = home(props);
    if (q.op === 'list') return reply({ ok: true, names: search("'" + folder + "' in parents").map(function (f) { return f.name; }) });
    var name = String(q.name || '');
    if (!/^[A-Za-z0-9._%!~*'()-]{1,250}$/.test(name)) return reply({ ok: false, error: 'bad name' });
    var found = search("'" + folder + "' in parents and name = '" + name.replace(/'/g, "\\'") + "'"), file = found.length ? found[0].id : null;
    if (q.op === 'get') return reply({ ok: true, data: file ? read(file) : null });
    if (q.op === 'put') {
      Drive.Files.create({ name: name, parents: [folder] }, Utilities.newBlob(String(q.data), 'text/plain', name));
      found.forEach(function (f) { trash(f.id); });
      return reply({ ok: true });
    }
    if (q.op === 'del') { found.forEach(function (f) { trash(f.id); }); return reply({ ok: true }); }
    return reply({ ok: false, error: 'unknown request' });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function search(what) {
  var out = [], page = null;
  do {
    var r = Drive.Files.list({ q: what + ' and trashed = false', fields: 'nextPageToken, files(id, name)', pageSize: 1000, pageToken: page });
    out = out.concat(r.files || []);
    page = r.nextPageToken;
  } while (page);
  return out;
}

function read(id) {
  var r = Drive.Files.get(id, { alt: 'media' });
  if (typeof r === 'string') return r;
  return r.getDataAsString ? r.getDataAsString() : Utilities.newBlob(r).getDataAsString();
}

function trash(id) {
  Drive.Files.update({ trashed: true }, id);
}

function home(props) {
  var id = props.getProperty('folder');
  if (id) { try { if (!Drive.Files.get(id, { fields: 'trashed' }).trashed) return id; } catch (err) { /* gone: make another */ } }
  var made = Drive.Files.create({ name: 'Foldbase (locked files)', mimeType: 'application/vnd.google-apps.folder' });
  props.setProperty('folder', made.id);
  return made.id;
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
