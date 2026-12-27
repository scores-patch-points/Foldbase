// release.mjs: a version is approved when enough named people have signed for exactly its files, with keys GitHub never holds.
// STAGED FOR LAUNCH: with no signers named, nothing here changes how the app behaves. Naming signers in TRUST turns it on (RELEASING.md).
// Once on, a list with fewer signers than the threshold approves nothing: it fails closed.
export const TRUST = Object.freeze({ threshold: 2, signers: Object.freeze([]) });   // signers: { name: 'Ada', key: '<base64 Ed25519 public key>' }
export const enforced = (trust = TRUST) => trust.signers.length > 0;
const te = new TextEncoder();
const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
export const sha256hex = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** what is signed: the commit, its date, what changed in plain words, and every file's hash, in one fixed order */
export const message = (r) => te.encode(`foldbase-release/1\n${JSON.stringify([r.commit, r.at, r.notes, Object.keys(r.files).sort().map((p) => [p, r.files[p]]), ...(r.kind ? [r.kind] : [])])}`);

/** the names of the trusted signers whose signature on this release verifies; one key counts once */
export async function approvals(release, trust = TRUST) {
  const names = [], seen = new Set();
  for (const s of trust.signers) {
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    try {
      const key = await crypto.subtle.importKey('raw', bytesOf(s.key), { name: 'Ed25519' }, false, ['verify']);
      for (const g of release.signatures || []) if (await crypto.subtle.verify({ name: 'Ed25519' }, key, bytesOf(g), message(release))) { names.push(s.name); break; }
    } catch (e) { /* an unreadable key or signature approves nothing */ }
  }
  return names;
}
const unapproved = (m) => Object.assign(new Error(m), { unapproved: true });
export async function check(release, commit, trust = TRUST) {
  if (!release || release.commit !== commit || !release.files) throw unapproved('nobody has approved that version');
  const by = await approvals(release, trust);
  if (by.length < Math.max(1, trust.threshold)) throw unapproved(`that version has ${by.length} of the ${trust.threshold} approvals it needs`);
  return by;
}
