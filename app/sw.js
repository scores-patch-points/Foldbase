// sw.js: the app installs, opens without a network, updates itself, and can be held on an earlier version.
// Normally: once all of a version is kept here and every file of it has been checked, the app opens from that, at once, and asks the host behind it whether there is a newer one
// (versions.mjs takes that whole and reloads when it interrupts nothing). Until then, and on a host that does not say what its files are: network first; the cache is the fallback when the network fails or stalls. Everything the app
// needs is taken when the worker is installed (SHELL, then LATER), so one visit is enough. Once one request has had to be given up on, the rest are
// answered from what is kept without waiting: a half-dead network costs one wait, not one per file.
// Held on a version (see versions.html): the page is served from the copy of that commit fetched from GitHub. This worker is always the
// current one, and on a step back versions.html is not held, so there is always a way forward again. An approved copy (signed releases) holds everything,
// its versions page and release check included: the host's word alone must not change what checks the signatures.
// The relay and local bridges (/o, /health, /about, /oc, /mail, /pair, /term) are never cached.
const CACHE = 'eodb-shell-2', PIN = 'eodb-pin';
/* WHAT HELPERS FETCH, for Heimdall (flow-watch.js): what this helper asks for itself, and what background workers ask for, which a browser sends through here. What a page asks for is counted by
   the page, and is marked here so that it is not counted twice. Only the address and how much. Told to an open page; with none open it is kept until one asks. */
const PASSED_ON = new WeakSet(), FLOWS = [], FLOW_LINE = typeof BroadcastChannel === 'function' ? new BroadcastChannel('foldbase-flow') : null, FLOW_AT = './__flow'; let flowSoon = null, flowGot = null;
const flowHost = (u) => { const x = new URL(u, self.location.href); return x.origin === self.location.origin ? 'Foldbase\u2019s own address' : x.host; };
function flowAdd(host, dir, what, bytes, n = 1) {
  const r = FLOWS.find((x) => x.host === host && x.dir === dir && x.what === what); if (r) { r.n += n; r.bytes += bytes || 0; if (bytes == null) r.u = true; } else FLOWS.push({ host, dir, what, ok: true, n, bytes: bytes || 0, ...(bytes == null ? { u: true } : {}) });
  return (flowSoon ||= new Promise((res) => setTimeout(res, 800)).then(flowTell).catch(() => {}).then(() => { flowSoon = null; }));
}
async function flowTell() {
  if (!FLOW_LINE || !FLOWS.length) return; const c = await caches.open('foldbase-flow'), was = await c.match(FLOW_AT), rows = [...(was ? await was.json() : []), ...FLOWS.splice(0)].slice(-300), id = Math.random().toString(36).slice(2);
  const got = new Promise((res) => { flowGot = (x) => { if (x === id) res(true); }; setTimeout(() => res(false), 2000); }); FLOW_LINE.postMessage({ id, rows }); if (await got) await c.delete(FLOW_AT); else await c.put(FLOW_AT, new Response(JSON.stringify(rows)));
}
if (FLOW_LINE) FLOW_LINE.onmessage = (e) => { const m = e.data || {}; if (m.got && flowGot) flowGot(m.got); else if (m.ask) caches.open('foldbase-flow').then((c) => c.match(FLOW_AT)).then((r) => { if (r) { FLOWS.push({ host: 'Foldbase\u2019s own address', dir: 'In', what: 'kept while no page was open', ok: true, n: 1, bytes: 0 }); return flowTell(); } }).catch(() => {}); };
const netFetch = self.fetch; if (typeof netFetch === 'function') self.fetch = function (input, init) {
  const p = netFetch.call(self, input, init); try { if (!(typeof input === 'object' && PASSED_ON.has(input))) { const host = flowHost(typeof input === 'string' ? input : input.url || String(input)); flowAdd(host, 'Out', 'a helper\u2019s request', 0); p.then((r) => { const k = r.headers.get('content-length'); flowAdd(host, 'In', 'a helper\u2019s answer', k == null ? null : Number(k) || 0); }).catch(() => {}); } } catch (e) { /* counting never stops the call */ } return p;
};
async function fromWorker(e, u) { try { const c = e.clientId && await self.clients.get(e.clientId); if (c && c.type !== 'window' && /^https?:$/.test(u.protocol)) await flowAdd(flowHost(u.href), 'Out', 'a worker\u2019s request', null); } catch (x) { /* as above */ } }   // regex-ok: url schemes
// shell:begin (written by tools/shell.mjs; do not edit by hand)
const SHELL = ['./', './account-places.mjs', './accounts.js', './agent-door.mjs', './agent-egress.mjs', './agent-fold.mjs', './agent-frontier.mjs', './agent-fs.mjs', './agent-gary.mjs', './agent.mjs', './ai-doors.mjs', './airtable-log.mjs', './airtable-swap.mjs', './airtable-sync.mjs', './airtable-ui.js', './always-on.js', './ap.mjs', './apprun-ui.js', './apprun.mjs', './apps.js', './archive-org.mjs', './archive-ui.js', './assistant-ui.js', './atproto.mjs', './automation.mjs', './big-folder-ui.js', './big-folder.mjs', './big-ui.js', './bookmarks.js', './box-far.mjs', './box-key.mjs', './box-line.mjs', './box-piece.mjs', './box-plan.mjs', './box-ui.js', './branches.mjs', './brand/favicon-32.png', './brand/favicon.svg', './brand/icon-180.png', './brand/mark-dark.svg', './brand/mark-light.svg', './browse-hops.mjs', './browser-core.mjs', './browser-host-android.mjs', './browser-host-framed.mjs', './browser-ui.mjs', './buffer-shim.mjs', './bulk-lane.mjs', './bulk-places.mjs', './cache.mjs', './capture.js', './carry-store.mjs', './carry.mjs', './chat.mjs', './cloud-ui.js', './clouds.mjs', './color-word.mjs', './commons-clock.mjs', './commons-cover.mjs', './commons-dmd.mjs', './commons-escape.mjs', './commons-fairness.mjs', './commons-fdic.mjs', './commons-immune.mjs', './commons-ledger.mjs', './commons-pace.mjs', './commons-peer.mjs', './commons-pool.mjs', './commons-repair.mjs', './commons-security.mjs', './commons-shadow.mjs', './commons-standing.mjs', './commons-trace.mjs', './commons-transport.mjs', './commons-vaccine.mjs', './compare.mjs', './connect-copy.mjs', './connect-ui.js', './connect.mjs', './connections.js', './contacts-google.mjs', './contacts-import.mjs', './contested-ui.mjs', './contested.mjs', './contextmenu.js', './copy-target.mjs', './cover.mjs', './crm.js', './dafthunk.mjs', './dav.mjs', './delete-ui.js', './delta.mjs', './design-ui.js', './design.mjs', './desk.mjs', './device-about.mjs', './devmap.mjs', './direct.mjs', './disk-ui.js', './doc-link.mjs', './dream.mjs', './drive-html.mjs', './drive.js', './editing.js', './elinor-here.mjs', './elinor-reply.mjs', './engine.mjs', './enginepin.js', './explore.js', './exposure.mjs', './extension-gate.js', './features.mjs', './feeds-ui.js', './feeds.mjs', './few-bytes-worker.mjs', './few-bytes.mjs', './file-gateway.mjs', './file-homes-ui.js', './file-homes.mjs', './fileedit.js', './find.mjs', './flow-watch.js', './folders-ui.js', './folders.mjs', './forget.mjs', './forks.mjs', './form-page.css', './form-page.mjs', './form.html', './forms-google.mjs', './forms-matrix.mjs', './forms-ui.js', './forms.mjs', './formulas.js', './games-ui.js', './games.mjs', './gdrive-ui.js', './gdrive.mjs', './gmail-imap.mjs', './gmail-keep.mjs', './gmail-page.mjs', './gmail-read.mjs', './gmail-store.mjs', './gmail-ui.js', './google-callback.html', './google-key.mjs', './google-login.mjs', './google-one.mjs', './google-ui.js', './graph.mjs', './hash-ahead.mjs', './heimdall-ui.js', './heimdall.mjs', './history.mjs', './home-line.mjs', './hyphae-place.js', './hyphae/access-journal.mjs', './hyphae/account.mjs', './hyphae/agent.mjs', './hyphae/ai-cleared.mjs', './hyphae/ai-eot.mjs', './hyphae/ai-journal.mjs', './hyphae/ai-shapes.mjs', './hyphae/ai-wall.mjs', './hyphae/bulk.mjs', './hyphae/commons.mjs', './hyphae/endings.mjs', './hyphae/index.mjs', './hyphae/kinds.mjs', './hyphae/latest.mjs', './hyphae/line-share.mjs', './hyphae/node.mjs', './hyphae/pair.mjs', './hyphae/prune.mjs', './hyphae/recovery.mjs', './hyphae/reseal.mjs', './hyphae/rules.mjs', './hyphae/splice.mjs', './hyphae/transport.mjs', './hyphae/wake.mjs', './icon-192.png', './icon-512.png', './inbox-storage.mjs', './inbox/client.mjs', './index.html', './infer-seal.mjs', './infer.mjs', './ingest.mjs', './ipfs-circle.mjs', './jmap.mjs', './keeping.mjs', './keys/con-figure/account-pockets.mjs', './keys/con-figure/own-list.mjs', './keys/con-figure/passkey.mjs', './keys/con-figure/pq-wrap.mjs', './keys/def-ground/box.mjs', './keys/def-pattern/agent-lease.mjs', './keys/entry-refs.mjs', './keys/eva-pattern/pin-head.mjs', './keys/ins-figure/agent-seal.mjs', './keys/ins-figure/beside-carry.mjs', './keys/ins-figure/beside.mjs', './keys/ins-figure/envelope.mjs', './keys/ins-figure/link.mjs', './keys/ins-figure/meet.mjs', './keys/ins-figure/merge-auth.mjs', './keys/ins-figure/pair-typed.mjs', './keys/ins-figure/pim-seal.mjs', './keys/ins-figure/recovery.mjs', './keys/ins-figure/welcome.mjs', './keys/ins-ground/agent-key.mjs', './keys/ins-pattern/account-recovery.mjs', './keys/ins-pattern/account-store.mjs', './keys/ins-pattern/keylogin.mjs', './keys/kdf.mjs', './keys/rec-pattern/eras.mjs', './keys/seg-figure/file-record.mjs', './keys/seg-figure/sealed.mjs', './keys/seg-ground/agent-gate.mjs', './keys/sig-figure/stay.mjs', './keys/sig-ground/agent-want.mjs', './keys/sig-pattern/auto-rotate.mjs', './kinds.mjs', './lane.mjs', './limits.mjs', './link.html', './live-gate-ui.js', './live-gate.mjs', './live-note.mjs', './livepage.js', './load-mark.js', './locked-page.mjs', './locked-ui.js', './logins.mjs', './made.mjs', './mail-summary.mjs', './mail-talk.js', './mailstore.mjs', './make-page.mjs', './make-start.mjs', './make.html', './maker-ui.js', './maker.mjs', './manifest.webmanifest', './marks.js', './matrix-chat.mjs', './matrix-shelf.mjs', './measured-loop.mjs', './media-lock.mjs', './media.mjs', './mentions.js', './mesh-chat.mjs', './mesh-data.mjs', './mesh-guess.mjs', './mesh-referents.mjs', './mesh-seal.mjs', './mesh-shake.mjs', './mesh-ui.js', './meshcore.mjs', './messages-ui.js', './mime.mjs', './mini/links.mjs', './mini/outbox.mjs', './naming.mjs', './native/boot.mjs', './native/client.mjs', './native/install.mjs', './native/kernel.mjs', './native/node/events.mjs', './native/node/fs.mjs', './native/node/globals.mjs', './native/node/seen.mjs', './native/node/shared.mjs', './native/node/sys.mjs', './native/rewrite.mjs', './native/store.mjs', './native/sw.js', './nearby-ui.js', './nearby.mjs', './net.mjs', './network-id.mjs', './network-plan.mjs', './network-ui.mjs', './nodered.mjs', './nostr-shelf.mjs', './nostr.mjs', './oauth-callback.html', './oc-find.mjs', './oc-session.mjs', './offline.html', './offline/base45.mjs', './offline/fountain.mjs', './offline/modem.mjs', './offline/pack.mjs', './offline/page.mjs', './offline/qr.mjs', './offline/rs.mjs', './once.mjs', './one-page.mjs', './opencode.mjs', './origin.mjs', './others-hold.mjs', './others-meet.mjs', './others-place.mjs', './others-ui.js', './others.mjs', './outlive-ui.js', './outlive.mjs', './outlook.mjs', './own-home.mjs', './own-model.mjs', './own-share.mjs', './owner-delete.mjs', './owner-fields.mjs', './pacing.mjs', './page-doing.mjs', './pagekinds.js', './pageread.js', './pairs.mjs', './panini.js', './passkey-door.mjs', './past.js', './paths.mjs', './peers-first.mjs', './peers.mjs', './people.js', './persona/rules.json', './pieced.mjs', './pim-trust.mjs', './pipe-address.js', './place-care.mjs', './place-delete.mjs', './places.mjs', './podcast-ui.js', './podcast.mjs', './pool.mjs', './portable/bundle.mjs', './portable/open.mjs', './portable/phr.mjs', './portal-node.mjs', './portal-page.mjs', './portal-ui.js', './portal.css', './portal.html', './portal.mjs', './presence.js', './private-area.mjs', './private-move.mjs', './private-ui.js', './project.mjs', './prune-ui.mjs', './publish-site.mjs', './pull.mjs', './pulse.mjs', './push-watch.mjs', './radio-chat.mjs', './read-whole.mjs', './readings.mjs', './recovery-ui.mjs', './redundancy.mjs', './relational.mjs', './relay-work-worker.mjs', './relay-work.mjs', './relays.mjs', './release.mjs', './remote-chat.mjs', './remote-drive.mjs', './remote-term.mjs', './repack.mjs', './resources.mjs', './reticulum/radio-text.mjs', './room-ui.js', './route-activity.mjs', './route-memory.mjs', './route-policy.mjs', './route-trails.mjs', './rules-space.mjs', './rules-ui.mjs', './running-ask.mjs', './running-ui.mjs', './safety-nudge.mjs', './scan.mjs', './scope-ui.js', './screen.mjs', './sealed-net.mjs', './sealed-page.mjs', './sealed-view.mjs', './searchpage.js', './security-guide.mjs', './setup/github-site.mjs', './setup/own-app.mjs', './setuppaths.js', './shards.mjs', './shred.mjs', './sidehide.js', './site-bundle.mjs', './site-hosts.mjs', './site-online-ui.js', './site-publish-ui.js', './site-publish.mjs', './site-ui.js', './small-lm.mjs', './source-airtable.mjs', './sources.js', './space-app.mjs', './space-file.mjs', './spacetint.js', './splice-pockets.mjs', './splice-ui.mjs', './storage-services.mjs', './storage-ui.js', './stores-ui.js', './stores.mjs', './styles/00-tokens.css', './styles/01-base.css', './styles/10-shell.css', './styles/11-overlays.css', './styles/20-controls.css', './styles/21-lists.css', './styles/30-home.css', './styles/31-documents.css', './styles/32-data.css', './styles/33-notes.css', './styles/34-media.css', './styles/35-chat.css', './styles/36-mail.css', './styles/37-browse.css', './styles/38-devices.css', './styles/39-settings.css', './styles/40-website.css', './styles/41-design.css', './styles/41-portals.css', './styles/42-maker.css', './styles/90-utilities.css', './subscribe.mjs', './suspect.mjs', './sweep.mjs', './syncmap-ui.mjs', './syncmap.mjs', './tableviews.js', './tabular.mjs', './term-commands.mjs', './term-list.mjs', './term-screen.mjs', './term-ui.mjs', './terminal-ui.js', './traffic-page.js', './transcribe.mjs', './transcript.mjs', './turn.mjs', './typed.js', './use-frame.html', './use-page.mjs', './use.css', './use.html', './vaccine-makers.mjs', './vault-page.mjs', './veil.mjs', './vendor/brotli/decode.js', './vendor/chat/account.mjs', './vendor/chat/answer.mjs', './vendor/chat/chats.mjs', './vendor/chat/extract.mjs', './vendor/chat/forget.mjs', './vendor/chat/ground.mjs', './vendor/chat/reader-client.mjs', './vendor/chat/text.mjs', './vendor/chat/view.mjs', './vendor/color-names.mjs', './vendor/dafthunk/anywhere.mjs', './vendor/fold/fold-chat-scope.js', './vendor/fold/fold.js', './vendor/foldchat/web.mjs', './vendor/forms/survey-core.min.css', './vendor/forms/survey-js-ui.min.js', './vendor/forms/survey.core.min.js', './vendor/formula/engine.js', './vendor/holodeck/holodeck-holons.js', './vendor/holodeck/holodeck-map.js', './vendor/js-yaml/js-yaml.mjs', './vendor/jsqr/jsQR.js', './vendor/khora-text.js', './vendor/konva/konva.min.js', './vendor/noble-secp256k1/curves/abstract/curve.js', './vendor/noble-secp256k1/curves/abstract/der.js', './vendor/noble-secp256k1/curves/abstract/fft.js', './vendor/noble-secp256k1/curves/abstract/frost.js', './vendor/noble-secp256k1/curves/abstract/hash-to-curve.js', './vendor/noble-secp256k1/curves/abstract/modular.js', './vendor/noble-secp256k1/curves/abstract/weierstrass.js', './vendor/noble-secp256k1/curves/secp256k1.js', './vendor/noble-secp256k1/curves/utils.js', './vendor/noble-secp256k1/hashes/_md.js', './vendor/noble-secp256k1/hashes/_u64.js', './vendor/noble-secp256k1/hashes/hmac.js', './vendor/noble-secp256k1/hashes/sha2.js', './vendor/noble-secp256k1/hashes/utils.js', './vendor/node-names.json', './vendor/opaque/opaque.mjs', './vendor/pacing.js', './vendor/papaparse/papaparse.min.js', './vendor/pharos/access.mjs', './vendor/pharos/browser-store.mjs', './vendor/pharos/carrier.mjs', './vendor/pharos/cells.json', './vendor/pharos/core.mjs', './vendor/pharos/ed25519.mjs', './vendor/pharos/gate.mjs', './vendor/pharos/identity-pure.mjs', './vendor/pharos/identity.mjs', './vendor/pharos/intake.mjs', './vendor/pharos/locator.mjs', './vendor/pharos/sync.mjs', './vendor/pharos/transport.mjs', './vendor/pharos/vendor/noble-curves/abstract/curve.js', './vendor/pharos/vendor/noble-curves/abstract/edwards.js', './vendor/pharos/vendor/noble-curves/abstract/fft.js', './vendor/pharos/vendor/noble-curves/abstract/frost.js', './vendor/pharos/vendor/noble-curves/abstract/hash-to-curve.js', './vendor/pharos/vendor/noble-curves/abstract/modular.js', './vendor/pharos/vendor/noble-curves/abstract/montgomery.js', './vendor/pharos/vendor/noble-curves/abstract/oprf.js', './vendor/pharos/vendor/noble-curves/ed25519.js', './vendor/pharos/vendor/noble-curves/utils.js', './vendor/pharos/vendor/noble-hashes/_md.js', './vendor/pharos/vendor/noble-hashes/_u64.js', './vendor/pharos/vendor/noble-hashes/sha2.js', './vendor/pharos/vendor/noble-hashes/utils.js', './vendor/pharos/vendor/noble-pq/curves/abstract/curve.js', './vendor/pharos/vendor/noble-pq/curves/abstract/der.js', './vendor/pharos/vendor/noble-pq/curves/abstract/edwards.js', './vendor/pharos/vendor/noble-pq/curves/abstract/fft.js', './vendor/pharos/vendor/noble-pq/curves/abstract/frost.js', './vendor/pharos/vendor/noble-pq/curves/abstract/hash-to-curve.js', './vendor/pharos/vendor/noble-pq/curves/abstract/modular.js', './vendor/pharos/vendor/noble-pq/curves/abstract/montgomery.js', './vendor/pharos/vendor/noble-pq/curves/abstract/oprf.js', './vendor/pharos/vendor/noble-pq/curves/abstract/weierstrass.js', './vendor/pharos/vendor/noble-pq/curves/ed25519.js', './vendor/pharos/vendor/noble-pq/curves/misc.js', './vendor/pharos/vendor/noble-pq/curves/nist.js', './vendor/pharos/vendor/noble-pq/curves/utils.js', './vendor/pharos/vendor/noble-pq/hashes/_blake.js', './vendor/pharos/vendor/noble-pq/hashes/_md.js', './vendor/pharos/vendor/noble-pq/hashes/_u64.js', './vendor/pharos/vendor/noble-pq/hashes/blake1.js', './vendor/pharos/vendor/noble-pq/hashes/blake2.js', './vendor/pharos/vendor/noble-pq/hashes/hkdf.js', './vendor/pharos/vendor/noble-pq/hashes/hmac.js', './vendor/pharos/vendor/noble-pq/hashes/legacy.js', './vendor/pharos/vendor/noble-pq/hashes/sha2.js', './vendor/pharos/vendor/noble-pq/hashes/sha3.js', './vendor/pharos/vendor/noble-pq/hashes/utils.js', './vendor/pharos/vendor/noble-pq/hybrid.js', './vendor/pharos/vendor/noble-pq/ml-kem.js', './vendor/pharos/vendor/noble-pq/utils.js', './vendor/phosphor.js', './vendor/pipe/libcurl.mjs', './vendor/pipe/libcurl.wasm', './vendor/pipe/no-wasm.mjs', './vendor/qrcode.js', './versions.html', './versions.mjs', './video-link.mjs', './view-page.mjs', './view.html', './viewing.js', './viewkept.mjs', './viewmode.js', './vlc.js', './webcache.js', './webdav-carrier.mjs', './whose-ui.js', './whose.mjs', './wikiprofile.js', './witness-ui.mjs', './witness.mjs', './wordat.js', './work.mjs', './worker.mjs', './writers.mjs'];
const LATER = ['./few-bytes-en1.json', './vendor/editors/calendar.js', './vendor/editors/crypto.js', './vendor/editors/docs.css', './vendor/editors/docs.js', './vendor/editors/edit-docx.css', './vendor/editors/edit-docx.js', './vendor/editors/edit-pdf.js', './vendor/editors/edit.js', './vendor/editors/pdf-text.js', './vendor/editors/pdf-viewer.css', './vendor/editors/pdf.worker.js', './vendor/editors/sheets.css', './vendor/editors/sheets.js', './vendor/editors/view.js', './vendor/falsify.js', './vendor/fonts/anton-400.woff2', './vendor/fonts/bebas-neue-400.woff2', './vendor/fonts/caveat-400.woff2', './vendor/fonts/caveat-700.woff2', './vendor/fonts/inter-400.woff2', './vendor/fonts/inter-700.woff2', './vendor/fonts/lora-400.woff2', './vendor/fonts/lora-700.woff2', './vendor/fonts/montserrat-400.woff2', './vendor/fonts/montserrat-700.woff2', './vendor/fonts/oswald-400.woff2', './vendor/fonts/oswald-700.woff2', './vendor/fonts/playfair-display-400.woff2', './vendor/fonts/playfair-display-700.woff2', './vendor/fonts/poppins-400.woff2', './vendor/fonts/poppins-700.woff2', './vendor/fonts/space-mono-400.woff2', './vendor/fonts/space-mono-700.woff2', './vendor/matrix/matrix.js'];
// shell:end
// the way back is never held on a version. A host may serve versions.html as /versions (Cloudflare redirects it), so both are named.
const WAY_BACK = /^\/(versions(\.html|\.mjs)?|release\.mjs|sw\.js)$/;   // regex-ok: path
// a response that arrived through a redirect cannot answer a page load later: keep its content without that mark
const plain = async (res) => (res.redirected ? new Response(await res.blob(), { status: res.status, headers: res.headers }) : res);
const STALL_MS = 2500;   // typed gap: how long a silent server is waited for before the cached copy opens
const SLOW_FOR = 60000;   // typed gap: how long after a silent server the kept copy is used first
const UNKEPT_MS = 8000;   // typed gap: how long a silent server is waited for when there is nothing kept to show instead
let slowUntil = 0;
const GIVEN = new Set();   // the pages that were given a kept file without the host having answered: they may be older than the host (versions.mjs asks as it loads)
/* PUTTING A FILE AWAY. The browser takes the old copy out before the new one is in, so an app closed at that moment (a phone does it all the time) lost the
   file, and the next start with no network waited for it for ever (seen in Chrome, 23 Dec 2026: one start in nine closed the moment the app was up). So a
   file that has not changed is not written again, and one that has is written beside the old one first; `had` reads that one if the other is gone. */
const beside = (url) => { const u = new URL(url, self.location.href); u.search = '?eodb-next'; return u.href; };
const sameFile = async (a, b) => {
  const x = a.headers.get('etag'); if (x && x === b.headers.get('etag')) return true;
  const [p, q] = (await Promise.all([a.clone().arrayBuffer(), b.clone().arrayBuffer()])).map((y) => new Uint8Array(y));
  return p.length === q.length && p.every((v, i) => v === q[i]);
};
async function save(c, r, res) {
  const url = typeof r === 'string' ? r : r.url, was = await c.match(r); if (was && await sameFile(was, res)) return;
  if (was) await c.put(beside(url), res.clone());
  await c.put(r, res);
  if (was) await c.delete(beside(url));
}
// a page of words where a script, a style or a picture should be (a sign-in page of a network, a host that answers everything with its front page) is never kept as one
const wrongKind = (url, res) => /\.(m?js|css|json|webmanifest|png|svg|wasm|woff2?)$/.test(new URL(url, self.location.href).pathname) && /^text\/html/i.test(res.headers.get('content-type') || '');   // regex-ok: file and content types
const had = async (r, opts) => await caches.match(r, opts) || caches.match(beside(typeof r === 'string' ? r : r.url));
// a file the host has not got (config.js, which most copies have none of) is kept as empty: asked for with no network, a script that is not kept holds the page
async function keep(c, p) { const r = await fetch(p, { cache: 'no-cache' }); if (r.ok) { if (!wrongKind(p, r)) await save(c, p, await plain(r)); } else if (r.status === 404 && p === './config.js') await c.put(p, new Response('', { headers: { 'content-type': 'text/javascript' } })); return r.status; }
const keepAll = async (list) => { const c = await caches.open(CACHE); for (let i = 0; i < list.length; i += 12) await Promise.allSettled(list.slice(i, i + 12).map(async (p) => { if (!(await c.match(p))) await keep(c, p); })); };
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(async (c) => (await c.match('./index.html') ? takeNew() : Promise.allSettled(SHELL.concat('./config.js').map((p) => keep(c, p)))))); });
/* TAKING A NEW VERSION. All of it is put beside the kept copy first (NEXT), and changes places with it only when it is whole: a host that is half published, a network that ends, no room left
   or an app closed in the middle leave the kept copy as it was. A change of places that was cut off is finished when this worker next starts (MOVING). Where the host has files.txt
   (tools/site-list.mjs) only what changed is fetched, and each file must be the one that is named there. */
const NEXT = 'eodb-next', WHOLE = './__whole';
const sha256 = async (res) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function move() {
  if (!await caches.has(NEXT)) return;
  const next = await caches.open(NEXT), whole = await next.match(WHOLE); if (!whole) return;
  const c = await caches.open(CACHE), of = await whole.text();
  for (const k of await next.keys()) { if (k.url === new URL(WHOLE, self.location.href).href) continue; const r = await next.match(k); if (r) { await c.put(k, r); await next.delete(k); } }
  if (of) await (await caches.open(PIN)).put('/__have', new Response(of));   // which version the kept copy is (versions.mjs)
  let v = {}; try { v = JSON.parse(of); } catch (e) { /* a host that does not say */ } await setFirst(v.checked && v.sha || '');
  await caches.delete(NEXT);
}
let MOVING = (async () => move())().catch(() => {});
/* OPENING FROM WHAT IS KEPT. FIRST is the version the kept copy is, written only when every file of it is here and is the one the host's list names. A start asks the host behind itself what is newest;
   if the start after that still finds the same newer version untaken (the kept one may be too broken to take it), it goes to the network, as before. So nobody is held on an old version by this. */
const FIRST_AT = '/__first', BEHIND_AT = '/__behind'; let FIRST;
const noted = async (at) => { const r = await (await caches.open(PIN)).match(at); return r ? r.text() : ''; };
const firstIs = () => (FIRST ??= noted(FIRST_AT).catch(() => ''));
async function setFirst(sha) { const c = await caches.open(PIN); FIRST = Promise.resolve(sha); await c.delete(BEHIND_AT); if (sha) await c.put(FIRST_AT, new Response(sha)); else await c.delete(FIRST_AT); }
async function startFrom(e) {
  const mine = await firstIs(); if (!mine) return;
  if (await noted(BEHIND_AT)) { await setFirst(''); return; }
  e.waitUntil(hostSays().then(async (v) => { if (v && v.sha !== mine && await firstIs() === mine) await (await caches.open(PIN)).put(BEHIND_AT, new Response(v.sha)); }).catch(() => {}));
}
/** once the app is up: what is kept is held against the host's list, only what differs is fetched, and FIRST is written if all of it is right (take, below) */
async function checkWhole() { if (!await firstIs() && await siteList()) await takeNew(); }
const hostSays = async () => { try { const v = await (await fetch('./version.json', { cache: 'no-store' })).json(); return v && /^[0-9a-f]{40}$/.test(v.sha) ? v : null; } catch (e) { return null; } };   // regex-ok: commit id
/** { sha, files: name -> hash }, null when the host has no list, false when it is cut short */
async function siteList() {
  const r = await fetch('./files.txt', { cache: 'no-cache' }); if (r.status >= 500 || r.status === 429) return false;
  const lines = r.ok ? (await r.text()).trimEnd().split('\n') : []; if (lines[0] !== 'foldbase-files 1') return null;
  const sha = (lines[1] || '').split(' ')[1], files = new Map(lines.slice(2, -1).map((l) => { const x = l.split(' '); return [x.slice(3).join(' '), x[1]]; }));
  return lines.at(-1) === `end ${lines.length - 3}` ? { sha, files } : false;
}
async function take(sha) {
  MOVING = move().catch(() => {}); await MOVING;
  const v = await hostSays(), list = await siteList(); sha = sha || (v && v.sha) || '';
  if (list === false || v && v.sha !== sha || list && sha && list.sha !== sha) return false;
  const c = await caches.open(CACHE), next = await caches.open(NEXT), all = SHELL.concat(LATER, './config.js'); let ok = true;
  const one = async (p) => {
    const was = await c.match(p), want = list && list.files.get(p === './' ? 'index.html' : p.slice(2)); if (!was && LATER.includes(p)) return;
    if (want && was && await sha256(was) === want) return void await next.delete(p);
    if (want) { const n = await next.match(p); if (n && await sha256(n) === want) return; }
    let r = await fetch(p, { cache: 'no-cache' });
    if (r.status === 404 && p === './config.js') r = new Response('', { headers: { 'content-type': 'text/javascript' } });
    if (!r.ok || wrongKind(p, r) || want && await sha256(r) !== want) throw new Error(`${p} did not come`);
    if (was && await sameFile(was, r)) await next.delete(p); else await next.put(p, await plain(r));
  };
  for (let i = 0; ok && i < all.length; i += 12) for (const x of await Promise.allSettled(all.slice(i, i + 12).map(one))) if (x.status === 'rejected') ok = false;
  const after = ok && await hostSays(); if (!ok || after && after.sha !== sha) return false;   // published again meanwhile: it may be half of each
  await next.put(WHOLE, new Response(after ? JSON.stringify({ sha, at: after.at || '', ...(list ? { checked: true } : {}) }) : ''));
  MOVING = move(); await MOVING; slowUntil = 0; return true;
}
// one at a time, whichever worker asks
const takeNew = async (sha) => { const go = () => take(sha), locks = self.navigator && self.navigator.locks; try { return { ok: await (locks ? locks.request('eodb-next', go) : go()) }; } catch (e) { return { ok: false }; } };
// asked by the page (versions.mjs): was I given kept files? and, when a newer version is out: take all of it
self.addEventListener('message', (e) => { const p = e.ports && e.ports[0], t = p && e.data && e.data.type; if (t === 'served-kept') p.postMessage({ kept: GIVEN.has(e.source && e.source.id) }); else if (t === 'take-new') e.waitUntil(takeNew(e.data.sha).then((r) => p.postMessage(r))); });
// the large files, once the app is up and asks (index.html): never in the way of a start
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'keep-later') e.waitUntil(keepAll(SHELL.concat(LATER)).then(() => keepAll(SHELL.concat(LATER))).then(async () => { const c = await caches.open(CACHE); let missing = 0; for (const p of SHELL.concat(LATER)) if (!(await c.match(p))) missing++; e.source && e.source.postMessage({ type: 'kept', missing }); }).then(checkWhole).catch(() => {})); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('eodb-shell-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
const VERSIONS_PAGE = /^\/versions(\.html)?$/;   // regex-ok: path
// is this request for the way back? On a step back: the versions page, and what that page itself loads. The same files asked for by the held app stay held.
async function wayBack(e, path) {
  if (!WAY_BACK.test(path)) return false;
  if (VERSIONS_PAGE.test(path) || path === '/sw.js') return true;
  const from = e.clientId && await self.clients.get(e.clientId);
  return !!from && VERSIONS_PAGE.test(new URL(from.url).pathname);
}
async function pinned() { try { const r = await (await caches.open(PIN)).match('/__pin'); const p = r && await r.json(); return p && /^[0-9a-f]{40}$/.test(p.sha) ? p : null; } catch (e) { return null; } }   // regex-ok: commit id
async function held(pin, path, navigate) {
  const c = await caches.open(`eodb-v-${pin.sha}`);
  const hit = await c.match(VERSIONS_PAGE.test(path) ? '/versions.html' : navigate || path === '/' ? '/index.html' : path);
  if (!hit) return new Response('not part of this version', { status: 404 });
  if (!navigate || pin.kept) return hit;   // kept: the everyday held copy, not a step back, so no warning bar
  const when = String(pin.at || '').slice(0, 10).replace(/[^0-9-]/g, '');   // regex-ok: date
  const bar = `<a href="/versions.html" style="position:fixed;left:8px;right:8px;top:env(safe-area-inset-top,0);z-index:2147483647;background:#f0b429;color:#141416;font:600 13px system-ui;text-align:center;padding:6px;border-radius:0 0 8px 8px;text-decoration:none">Earlier version (${when} ${pin.sha.slice(0, 7)}). Tap to change or return to the latest.</a>`;
  return new Response(`${await hit.text()}\n${bar}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
/* A PAGE THAT IS NOT PART OF THE APP IS NOT ANSWERED FROM IT (the owner met /elinor/ dead, 2027-01-02: the page new, the files it shares with the app from an older kept version, and nothing fitted). It and all it loads come from the
   host, as one; only with no network, from whatever is kept. */
const PART = new Set(SHELL.concat(LATER).map((p) => p.slice(1)));
async function notOurs(r, e) {
  const own = (at) => { const u = new URL(at); return u.origin === self.location.origin ? u.pathname : null; }, c = r.mode === 'navigate' ? null : e.clientId && self.clients && await self.clients.get(e.clientId).catch(() => null), at = r.mode === 'navigate' ? own(r.url) : c && c.type === 'window' ? own(c.url) : null;
  return !!at && /^\/elinor\//.test(at) && !PART.has(at);   // regex-ok: path
}
async function fresh(r, e) {
  await MOVING;
  const cached = await had(r, { ignoreSearch: r.mode === 'navigate' }) || (new URL(r.url).pathname === '/versions' ? await caches.match('./versions.html') : undefined);
  const ours = new URL(r.url).origin === self.location.origin;
  // our own files are always asked about again: a host may say they stay good for some minutes (GitHub Pages says ten), and a new build must show on the next load
  const ask = async (signal) => {
    const res = await fetch(r, { ...(ours ? { cache: 'no-cache' } : {}), ...(signal ? { signal } : {}) });
    if (ours && res.ok && wrongKind(r.url, res)) { if (cached) throw new Error('not that file'); return res; }
    if (res.ok && !(ours && cached && await firstIs() && !new URL(r.url).pathname.endsWith('/config.js'))) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(async (c) => save(c, r, await plain(copy)))); }
    return res;
  };
  const kept = () => { if (ours && cached) GIVEN.add(e.resultingClientId || e.clientId); return cached; };
  if (ours && r.mode === 'navigate') await startFrom(e);
  if (ours && cached && await firstIs() && !(await wayBack(e, new URL(r.url).pathname))) { if (new URL(r.url).pathname.endsWith('/config.js')) e.waitUntil(ask().catch(() => {})); return kept(); }   // config.js is the host's own and is in no list: what it says now is for the next start
  if (cached && (Date.now() < slowUntil || self.navigator && self.navigator.onLine === false)) return kept();
  const stop = new AbortController(), t = setTimeout(() => { if (cached) slowUntil = Date.now() + SLOW_FOR; stop.abort(); }, cached ? STALL_MS : UNKEPT_MS);
  try {
    const res = await ask(stop.signal);
    return res.status >= 500 ? kept() || res : res;
  } catch (err) {
    return kept() || (r.mode === 'navigate' && await had('./index.html')) || Response.error();
  } finally { clearTimeout(t); }
}
// A video that lives on another device: /media/<device>/<id>. The player asks for byte ranges; the page that is playing fetches them over its
// connection to that device. Nothing here is ever cached.
const MEDIA = /^\/media\/([0-9a-f]{8})\/([\w-]{1,64})$/, PIECE = 1024 * 1024;   // regex-ok: path
// These bytes, and what they are said to be, come from another device, and this answer comes from the app's own address: one that a browser opened as a page (text/html, image/svg+xml,
// anything +xml) would run that device's script as the app. So they go only to a player or to code that reads bytes, never to a page load or a script, under a type from this list
// or none, and marked so that they could run nothing even if they were opened.
const PLAYABLE = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-matroska', 'video/x-m4v', 'video/x-msvideo', 'video/mpeg', 'video/mp2t', 'video/3gpp',
  'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/opus', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/flac', 'audio/x-flac', 'audio/aiff', 'audio/x-aiff', 'audio/x-caf', 'audio/3gpp',
  'application/ogg', 'application/mp4']);
const typeFor = (mime) => { if (!mime) return 'video/mp4'; const t = String(mime).split(';')[0].trim().toLowerCase(); return PLAYABLE.has(t) ? t : 'application/octet-stream'; };
const INERT = { 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" };
async function media(e, server, id) {
  if (e.request.mode === 'navigate' || !['', 'video', 'audio'].includes(e.request.destination || '')) return new Response('a video plays in the app, it does not open as a page', { status: 403, headers: INERT });
  const client = await self.clients.get(e.clientId); if (!client) return new Response('no player', { status: 502, headers: INERT });
  const m = /bytes=(\d+)-(\d*)/.exec(e.request.headers.get('range') || ''), start = m ? +m[1] : 0, end = Math.min(m && m[2] ? +m[2] + 1 : start + PIECE, start + PIECE);   // regex-ok: HTTP range
  const answer = await new Promise((res) => { const ch = new MessageChannel(), t = setTimeout(() => res({ error: 'timed out' }), 40000); ch.port1.onmessage = (x) => { clearTimeout(t); res(x.data); }; client.postMessage({ type: 'media-range', server, id, start, end }, [ch.port2]); });
  if (answer.error) return new Response(answer.error, { status: 502, headers: INERT });
  if (!Number.isSafeInteger(answer.size) || answer.size < 0) return new Response('that is not the size of anything', { status: 502, headers: INERT });
  if (start >= answer.size) return new Response(null, { status: 416, headers: { ...INERT, 'content-range': `bytes */${answer.size}` } });
  return new Response(answer.bytes, { status: 206, headers: { ...INERT, 'content-type': typeFor(answer.mime), 'content-range': `bytes ${start}-${start + answer.bytes.byteLength - 1}/${answer.size}`, 'accept-ranges': 'bytes', 'content-length': String(answer.bytes.byteLength), 'cache-control': 'no-store' } });
}
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url); try { PASSED_ON.add(r); e.waitUntil(fromWorker(e, u)); } catch (x) { /* counting never stops an answer */ }
  if (r.method !== 'GET') return;
  const own = u.origin === self.location.origin;
  const video = own && MEDIA.exec(u.pathname); if (video) { e.respondWith(media(e, video[1], video[2])); return; }
  if (!own && u.hostname !== 'cdn.jsdelivr.net') return;
  if (own && /^\/(o|oc|mail|term|health|about|pair|reader)(\/|$)/.test(u.pathname)) return;   // regex-ok: path
  if (own && u.pathname === '/version.json') return;
  if (own && u.pathname.includes('/elinor-files/')) return;   // her download is kept by what fetches it (elinor-here.mjs), not here as well
  e.respondWith((async () => {
    if (own && await notOurs(r, e)) try { return await fetch(r, { cache: 'no-cache' }); } catch (err) { return await had(r) || Response.error(); }
    if (own) { const pin = await pinned(); if (pin && (pin.kept || !(await wayBack(e, u.pathname)))) return held(pin, u.pathname, r.mode === 'navigate'); }
    return fresh(r, e);
  })());
});
