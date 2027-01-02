// soon.mjs: what was just asked to be safe, kept small until it is cut into pieces (live.mjs). A database saves a few hundred bytes at a time; cut and kept at once, each save would hold on to a piece of about 1 MB.
// A row of sealed files, <dir>/<n>. In each: a salt, then records one after another: [length][AES-256-GCM of { what was done } + bytes][tag]. The record's place in the file is its nonce, and every file has a key of its own, from the
// store's secret (said in the sealed log: ['soon', n, secret]) and its salt.
// READ BACK IN ORDER, UP TO THE FIRST RECORD THAT IS NOT WHOLE: what a crash leaves is a state the files really had, never a mixture.
// The log says which file goes on from it. All before that one is in the log already.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const SALT = 32, TAG = 16, LONGEST = 32 * 1024 * 1024;
const nonce = (i) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(i), 4); return b; };
const keyOf = (secret, n, salt) => crypto.createHmac('sha256', Buffer.from(secret, 'hex')).update(`soon ${n}\n`).update(salt).digest();

export function makeSoon(dir, secret) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = (n) => path.join(dir, String(n)), all = () => fs.readdirSync(dir).filter((x) => /^\d+$/.test(x)).map(Number).sort((a, b) => a - b);   // regex-ok: our own file names
  let n = 0, file = null, key = null, count = 0, size = 0, open = [], syncing = null, asked = null, broken = null;
  const put = async () => { const b = Buffer.concat(open); open = []; for (let i = 0; i < b.length;) i += (await file.write(b, i, b.length - i)).bytesWritten; };
  return {
    secret,
    /** every record from file `from` on, in order, into `take(what, bytes)` -> how many */
    async replay(from, take) {
      let done = 0;
      for (const k of all()) {
        if (k < from) { fs.rmSync(at(k)); continue; }
        const b = fs.readFileSync(at(k)); if (b.length < SALT) return done; const secretKey = keyOf(secret, k, b.subarray(0, SALT));
        for (let o = SALT, i = 0; o < b.length; i++) {
          if (o + 4 > b.length) return done; const len = b.readUInt32BE(o); if (len > LONGEST || o + 4 + len + TAG > b.length) return done; let p;
          try { const c = crypto.createDecipheriv('aes-256-gcm', secretKey, nonce(i)); c.setAuthTag(b.subarray(o + 4 + len, o + 4 + len + TAG)); p = Buffer.concat([c.update(b.subarray(o + 4, o + 4 + len)), c.final()]); } catch { return done; }
          const j = p.readUInt32BE(0); await take(JSON.parse(p.subarray(4, 4 + j).toString('utf8')), p.subarray(4 + j)); done++; o += 4 + len + TAG;
        }
      }
      return done;
    },
    /** go on in a new file -> its number. Nothing may be added meanwhile */
    async next() {
      if (file) { await this.sync(); await file.close(); } n = Math.max(n, all().at(-1) || 0) + 1; const salt = crypto.randomBytes(SALT); file = await fs.promises.open(at(n), 'wx', 0o600); await file.write(salt); key = keyOf(secret, n, salt); count = 0; size = 0; return n;
    },
    /** the files before this one are in the log now */
    forget() { for (const k of all()) if (k < n) fs.rmSync(at(k), { force: true }); },
    add(what, bytes = Buffer.alloc(0)) {
      if (broken) throw broken; const h = Buffer.from(JSON.stringify(what)), l = Buffer.alloc(4); l.writeUInt32BE(h.length); const c = crypto.createCipheriv('aes-256-gcm', key, nonce(count++)), body = Buffer.concat([c.update(l), c.update(h), c.update(bytes), c.final()]), len = Buffer.alloc(4); len.writeUInt32BE(body.length);
      open.push(len, body, c.getAuthTag()); size += body.length + 20;
    },
    /** all that was added is on the disk. Those who ask meanwhile share the next turn */
    sync() {
      if (broken) return Promise.reject(broken); if (syncing) return (asked ||= syncing.then(() => { asked = null; return this.sync(); }));
      return (syncing = (async () => { await null; try { if (open.length) { await put(); await file.datasync(); } } catch (e) { broken = e; throw e; } finally { syncing = null; } })());
    },
    get size() { return size; }, get any() { return count > 0; },
    async close() { if (!file) return; if (!broken) await this.sync(); await file.close(); file = null; },
  };
}
