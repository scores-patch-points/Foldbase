'use strict';
// The desktop app's logins. Chromium here keeps no passwords of its own, so Foldbase keeps them itself: each
// site's login sealed with the operating system's own key (safeStorage: the macOS keychain, Windows DPAPI, the
// Linux secret store), in a file only this computer reads. Nothing here ever holds a plaintext password on disk,
// and nothing leaves this computer: the page asks for one origin's login to fill it, and the main process
// decrypts it for that view alone. Without the OS key there is no vault at all: saving refuses rather than
// keeping a password in the clear.
const normalise = (url) => {
  let u;
  try { u = new URL(String(url)); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  if (!u.hostname || u.username || u.password) return '';
  const host = u.hostname.toLowerCase();
  const port = u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) ? `:${u.port}` : '';
  return `${u.protocol}//${host}${port}`;
};

function createPasswords({ safeStorage, fs, path, dir }) {
  const file = path.join(dir, 'passwords.json');
  const read = () => {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { logins: [] }; }
    return raw && Array.isArray(raw.logins) ? raw : { logins: [] };
  };
  const write = (logins) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ logins }, null, 2), { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch { /* created private already on most systems */ } };
  const seal = (username, password) => safeStorage.encryptString(JSON.stringify({ username, password })).toString('base64');
  const open = (blob) => JSON.parse(safeStorage.decryptString(Buffer.from(String(blob), 'base64')).toString('utf8'));

  const available = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };

  return {
    normalise,
    /** no OS key, no vault: the page says so instead of offering a save that would keep a secret in the clear */
    available,
    /** every saved login, without its password: what the Logins panel lists */
    list: () => read().logins.filter((l) => l && l.origin).map((l) => ({ origin: l.origin, username: l.username || '', updatedAt: l.updatedAt || '' })),
    /** one origin's login, decrypted for the view showing that origin alone */
    get: (origin) => {
      const o = normalise(origin);
      if (!o) return null;
      const found = read().logins.find((l) => l.origin === o);
      if (!found) return null;
      return { username: found.username || '', password: open(found.blob).password || '' };
    },
    /** keep one origin's login, replacing the last one kept for it. Refuses without the OS key. */
    save: (origin, username, password) => {
      const o = normalise(origin);
      if (!o) throw new Error('that is not a web address');
      if (!username || !password) throw new Error('a username and a password');
      if (!available()) throw new Error('no safe place keeps a secret on this computer');
      const kept = read().logins.filter((l) => l.origin !== o);
      kept.push({ origin: o, username: String(username).slice(0, 500), blob: seal(String(username).slice(0, 500), String(password)), updatedAt: new Date().toISOString() });
      write(kept);
      return { origin: o, username: String(username).slice(0, 500) };
    },
    /** forget one origin's login */
    remove: (origin) => {
      const o = normalise(origin);
      if (!o) return false;
      const kept = read().logins.filter((l) => l.origin !== o);
      const dropped = kept.length !== read().logins.length;
      write(kept);
      return dropped;
    },
  };
}

module.exports = { createPasswords, normalise };
