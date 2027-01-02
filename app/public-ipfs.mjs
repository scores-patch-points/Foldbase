// public-ipfs.mjs: a public website or blank form on IPFS, from this computer's own IPFS program (kubo.mjs). For what the person made public and nothing else: anyone can read it, and a copy somebody kept stays.
//
// ONE NAME PER SITE. Its key (IPNS) is made from a random secret that only the publishing device keeps, so the address stays while what it shows changes, and nobody else can change it.
// It runs in an IPFS program apart from the one that holds the person's sealed pieces (desktop/reach.cjs): its own identity, so a public page does not name the node private pieces move through. The internet address is the same.
// It is there while this computer is on. After that, only as long as somebody else keeps a copy, and the name lasts about two days.
import crypto from 'node:crypto';
import { keyFrom, speak } from './ipfs-carrier.mjs'; import { addressOf, MOST as PAGE } from './one-page.mjs';

const MOST_FILES = 2000, MOST = 64 * 1024 * 1024;   // typed gaps: hand-set
const FILE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,120}$/;   // regex-ok: a flat file name, as site-bundle.mjs makes them

export function publicIpfs({ api, word, log = () => {} }) {
  const call = speak(api, word), json = async (...a) => JSON.parse((await call(...a)).toString() || 'null');
  const placeOf = (secret) => {
    if (!/^[0-9a-f]{64}$/.test(secret || '')) throw new Error('the secret is 64 hex characters: the app gives it');   // regex-ok: hex format
    const id = crypto.createHash('sha256').update(`foldbase-public-ipfs/1|${secret}`).digest('hex').slice(0, 24); return { id, dir: `/public/${id}`, key: `public-${id}` };
  };
  const base = [['ipns-base', 'base36']];
  async function nameOf(secret) {
    const { key } = placeOf(secret), had = ((await json('key/list', base)).Keys || []).find((k) => k.Name === key);
    return had ? had.Id : (await json('key/import', [['arg', key], ['format', 'pem-pkcs8-cleartext'], ['allow-any-key-type', 'false'], ...base], { body: keyFrom(secret) })).Id;
  }
  let busy = Promise.resolve(); const turn = (f) => { const p = busy.then(f, f); busy = p.catch(() => {}); return p; };
  return {
    /** the site's lasting name, before anything is published */
    name: (secret) => turn(() => nameOf(secret)),
    /** put `files` ([{ path, text }]) as the whole site -> { name, cid }. What it showed before is no longer offered from here */
    put: (secret, files) => turn(async () => {
      if (!Array.isArray(files) || !files.length || files.length > MOST_FILES || !files.every((f) => f && typeof f.path === 'string' && FILE.test(f.path) && typeof f.text === 'string')) throw new Error('that is not a website');
      if (files.reduce((n, f) => n + Buffer.byteLength(f.text), 0) > MOST) throw new Error('the website is too large');
      const { dir, key } = placeOf(secret), next = `${dir}.next`, name = await nameOf(secret);
      await call('files/rm', [['arg', next], ['recursive', 'true'], ['force', 'true']]).catch(() => {});
      await call('files/mkdir', [['arg', next], ['parents', 'true'], ['cid-version', '1']]);
      for (const f of files) await call('files/write', [['arg', `${next}/${f.path}`], ['create', 'true'], ['truncate', 'true'], ['cid-version', '1'], ['raw-leaves', 'true']], { body: Buffer.from(f.text) });
      await call('files/rm', [['arg', dir], ['recursive', 'true'], ['force', 'true']]).catch(() => {});
      await call('files/mv', [['arg', next], ['arg', dir]]);
      const cid = (await json('files/stat', [['arg', dir], ['hash', 'true']])).Hash;
      await call('name/publish', [['arg', `/ipfs/${cid}`], ['key', key], ['lifetime', '48h'], ['ttl', '1m'], ['allow-offline', 'true'], ['resolve', 'false']], { ms: 180_000 });   // the program says it again by itself every few hours
      call('routing/provide', [['arg', cid], ['recursive', 'true']], { ms: 300_000 }).catch((e) => log(e.message));   // told to the network now, not at its next round
      return { name, cid };
    }),
    /** one page as one file (one-page.mjs), at the address that is its own hash -> { cid } */
    page: (text) => turn(async () => {
      const body = Buffer.from(String(text)), cid = await addressOf(body); if (!body.length || body.length > PAGE) throw new Error('that is not a page'); const at = `/public/pages/${cid}`;
      await call('files/write', [['arg', at], ['create', 'true'], ['truncate', 'true'], ['parents', 'true'], ['cid-version', '1'], ['raw-leaves', 'true']], { body }); const got = (await json('files/stat', [['arg', at], ['hash', 'true']])).Hash; if (got !== cid) throw new Error('the page was not kept as it is');
      call('routing/provide', [['arg', cid]], { ms: 300_000 }).catch((e) => log(e.message)); return { cid };
    }),
    pageEnd: (cid) => turn(async () => { if (!/^bafkrei[a-z2-7]{52}$/.test(cid)) throw new Error('not a page'); await call('files/rm', [['arg', `/public/pages/${cid}`], ['force', 'true']]).catch(() => {}); await call('repo/gc', [['quiet', 'true']], { ms: 300_000 }).catch((e) => log(e.message)); }),   // regex-ok: an address
    /** stop offering it, and forget its key here */
    end: (secret) => turn(async () => {
      const { dir, key } = placeOf(secret);
      await call('files/rm', [['arg', dir], ['recursive', 'true'], ['force', 'true']]).catch(() => {});
      await call('key/rm', [['arg', key]]).catch(() => {}); await call('repo/gc', [['quiet', 'true']], { ms: 300_000 }).catch((e) => log(e.message));
    }),
  };
}
