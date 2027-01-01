// map-data.mjs: what is WRITTEN about every act of encryption and provisioning, placed on the EO cube (app/vendor/pharos/cells.json: 9 operators x 3 grains = 27 cells).
// map.mjs derives the rest (which cells are filled, which are empty, the table, the quantum classes) and the test (test/keys-map.test.mjs) checks every claim of "where" still holds.
//
// Stamp: 2026-12-14, read at Foldbase 8a97b08 plus the move that made this folder and the work after it (the outside-agent lease and gate and the attack tests on that gate (gate-falsify*.test.mjs), the post-quantum cosignature, the key-age measure, four unlock modules moved). Scope: app/ only. extension/, desktop/, android/ and the site were NOT read for this map (typed gap).
//
// An ACT is one thing a person or a device does with a key or with who may hold one. kind: 'seal' (it makes, opens, wraps, destroys or vouches for a secret) or 'provision' (it decides who is in, or who may do what).
// basis says who put the act in its cell, and it is the thing to doubt first:
//   spec      the owner's own assignment (pharos-spec-v1.md "Concepts" table; cube-roles.md; the cell a node-roles job is given). A change here is the owner's call.
//   declared  the code says so itself (a kind's `cell`, or a module's header: "the Convener, INS·Pattern"). Derivable from the file; checked here only by its `where`.
//   nominated my reading, when neither of the above covers the act. A nomination is a proposal and nothing more: move it if you read it differently.
// state: built = a person can do it today; partly = some of it (`note` says what is missing).
// quantum: what a COPY RECORDED TODAY gives a future quantum adversary (QUANTUM.md has the reasoning and the rollout):
//   hybrid     closed: X-Wing (X25519 + ML-KEM-768) agrees the key
//   mixed      (empty since 2026-12-22: hybrid for a device made after 8a97b08, P-256 for one that published a P-256 key before; the P-256 path is deleted, F3)
//   symmetric  no asymmetric agreement at this act (AES-256, HMAC, a password-stretched key): a quantum computer only halves the exponent
//   broken     a P-256 key agreement: a recorded copy opens later. A typed gap.
//   forgery    a signature (Ed25519, ECDSA): needs the computer at attack time, not a recording. A typed gap: ML-DSA-65 is vendored and a cosignature is built and tested (keys/ins-figure/pq-sign.mjs) but the engine does not make or ask for it yet.
//   channel    the act carries a key in the clear: as safe as the channel it travels. A typed gap where the channel is recorded.
//   none       no secret is established here
/** the one stamp: what the map was read at, and what it did not read. The README and the header above say it from here. */
export const STAMP = '2026-12-14, Foldbase `8a97b08` plus the work after it: the move that made this folder, the outside-agent lease and gate and the attack tests on that gate (gate-falsify*.test.mjs), the post-quantum cosignature, the key-age measure, and four unlock modules moved. Scope: `app/` only. `extension/`, `desktop/`, `android/` and the site were not read for this map (typed gap).';
export const KINDS = { seal: 'encryption', provision: 'provisioning' };
export const BASIS = { spec: 'spec', declared: 'declared', nominated: 'nominated' };
export const STATE = { built: 'built', partly: 'partly' };
export const QUANTUM = { hybrid: 'hybrid', mixed: 'mixed', symmetric: 'symmetric', broken: 'broken', forgery: 'forgery', channel: 'channel', none: 'none' };

const A = (id, kind, cell, basis, state, quantum, where, says, note) => ({ id, kind, cell, basis, state, quantum, where, says, ...(note ? { note } : {}) });

export const ACTS = [
  // ---- NUL: hold, forget -----------------------------------------------------------------------------------------------------------------------------------------------
  A('keep-nothing', 'seal', 'NUL·Ground', 'nominated', 'partly', 'none', ['vendor/pharos/browser-store.mjs', 'memoryBackend'],
    'A private window keeps its keys in memory and leaves nothing on the device.', 'Nothing promises the browser does not write elsewhere (node-roles-data.mjs says the same of NUL·Ground).'),
  A('erase-one', 'seal', 'NUL·Figure', 'spec', 'partly', 'none', ['engine.mjs', 'eraseFrom'],
    'Takes one thing out of the places it is kept (the tombstone holds the place).', 'A relay can be asked to forget; a mailbox or drive folder can only be asked to move it to the trash.'),
  A('hold-locked', 'seal', 'NUL·Pattern', 'spec', 'built', 'none', ['engine.mjs', 'setPlaceRole'],
    'A place holds sealed pieces it cannot open, for others to collect (the blind relay, a mailbox, a drive folder).'),
  A('relay-store', 'seal', 'NUL·Pattern', 'spec', 'built', 'none', ['relay.mjs', 'blind object store'],
    'The relay itself: list, get and create-only put of ciphertext, and no idea what it holds.'),
  // ---- SIG: attend ------------------------------------------------------------------------------------------------------------------------------------------------------
  A('read-login-use', 'provision', 'SIG·Figure', 'nominated', 'partly', 'none', ['keys/sig-figure/login-use.mjs', 'export async function loginUse'],
    'The trail of a shared login: which offer was used, by whom, when, and whether the owner\'s device served or refused it. What was asked (method, path, the service\'s answer code) is in a note the owner\'s device sealed to its own key, so only that device reads it.', 'Partly: a reading, not an alarm; no page shows it; the owner is the only device that offers a login for now, so it is the only one that can read the detail.'),
  A('read-audit', 'provision', 'SIG·Figure', 'spec', 'partly', 'none', ['hyphae/access-journal.mjs', 'JOURNAL'],
    'Who was given what and when, recorded on the account and never in the pocket.', 'Grants are journaled; removals and key changes are not. What an AI was shown is recorded (hyphae/ai-journal.mjs): by the keeper in the space\'s folder, by the app in the account\'s own log.'),
  A('agent-want', 'provision', 'SIG·Ground', 'nominated', 'partly', 'none', ['keys/sig-ground/agent-want.mjs', 'export function want'],
    'An outside agent (a model provider, an MCP client, the HTTP API) says what it wants: who it is, what for, which tools, and whether it gets sealed or gated content.', 'This is the outside agent\'s want only. The Beacon the spec means (a DEVICE says which slice of the space it wants, so that only that slice is wrapped to it) is still not built: hyphae/test/reseal.test.mjs holds it as a todo.'),
  A('stay-unlocked', 'seal', 'SIG·Figure', 'nominated', 'built', 'symmetric', ['keys/sig-figure/stay.mjs', 'generateKey'],
    'A device that has unlocked a space keeps its password locked under a key the browser will not export, so the space opens again without asking.', 'Its header said this keeps the files safe from a reader. It does not: on 2026-12-14 (exploratory, one run) the raw bytes of a key the browser will not export were read from Chromium\'s IndexedDB files, so a copy of the profile gives the password. Only "Ask for my password every time" (or a lock switch) keeps nothing here.'),
  A('key-age', 'seal', 'SIG·Pattern', 'nominated', 'partly', 'none', ['keys/sig-pattern/key-age.mjs', 'export function keyAge'],
    'Reads from the log how long the key in use has been in use: since the founder last changed it, or since the log began.', 'A measure and nothing more. There is no limit and no default (when a key is old enough to change is the owner\'s to choose), the clock is the writer\'s own, and neither the engine nor a screen asks for it yet.'),
  A('auto-rotate', 'seal', 'SIG·Pattern', 'nominated', 'built', 'none', ['keys/sig-pattern/auto-rotate.mjs', 'export function judge'],
    'Says when the space key is due to change by itself (30 days, with 7 days of grace after a link is made) and what holds it: a device that could not be given the new key, a link made lately, or a saved way back in that cannot be written again. The engine makes the change.', 'The two periods are chosen by hand, not measured. The clock is this device\'s own. It runs only while the maker\'s app is running, and a change does not protect copies already taken.'),
  A('learn-lease-narrowing', 'provision', 'SIG·Pattern', 'nominated', 'partly', 'none', ['keys/sig-pattern/lease-ablate.mjs', 'export async function ablate'],
    'Finds which opened fields and files made a difference to what an outside agent did, by withholding them together and comparing the outcome with the baseline\'s own variation, and proposes a narrower lease.', 'A measurement and a tighten-only proposal (it can close, never open). Nothing runs it from a door or a screen; what counts as the outcome is the owner\'s stake; a noisy outcome key is not tested; no evidence of a difference is not no difference; and it runs the task again.'),
  A('learn-rekey-rhythm', 'seal', 'SIG·Pattern', 'nominated', 'partly', 'none', ['keys/sig-pattern/rekey-rhythm.mjs', 'export function rhythm'],
    'Reads when the founder changed the key and says whether that is a rhythm: more regular than every random schedule of the same number of changes in the same span. If so, it proposes the median gap as an interval.', 'A proposal that nothing applies. It cannot tell a key change made for a removal from one made for age (one kind of entry), says "too few" or "not evidenced" for most real spaces, and uses the writer\'s clock.'),
  // ---- INS: make ------------------------------------------------------------------------------------------------------------------------------------------------------
  A('make-space', 'provision', 'INS·Ground', 'spec', 'built', 'none', ['engine.mjs', 'export async function openSpace'],
    'Makes an empty space, which has one key and one founder.'),
  A('space-key', 'seal', 'INS·Ground', 'nominated', 'built', 'symmetric', ['engine.mjs', 'export async function openSpace'],
    'The key that opens a whole space is made with the space and kept on the founder.'),
  A('workspace-key', 'seal', 'INS·Ground', 'nominated', 'built', 'symmetric', ['keys/ins-ground/agent-key.mjs', 'One random 256-bit key per workspace root'],
    'The agent workspace has a key of its own, kept in this browser.'),
  A('device-wrap-key', 'seal', 'INS·Figure', 'nominated', 'built', 'hybrid', ['engine.mjs', 'ensureBox'],
    'A device makes the key a founder wraps the space key to.', 'Hybrid only since 2026-12-22 (PQ-FOLD-2026-12-22.md, F3): the P-256 box key and the code to read a wrap made to one are deleted, because the Fold had not launched. A store an older build left P-256 slots in is ignored. test/no-classical-kex.test.mjs holds it.'),
  A('seal-object', 'seal', 'INS·Figure', 'nominated', 'built', 'symmetric', ['keys/ins-figure/envelope.mjs', 'export async function seal'],
    'Every object gets a fresh content key, and that key is wrapped under the space\'s current epoch key.'),
  A('sign-entry', 'seal', 'INS·Figure', 'spec', 'built', 'forgery', ['vendor/pharos/identity.mjs', 'export function signNew'],
    'A device signs what it writes as itself (Ed25519).'),
  A('offer-by-password', 'seal', 'INS·Figure', 'spec', 'built', 'symmetric', ['keys/ins-figure/link.mjs', 'PBKDF2'],
    'A join link sealed under a password, to send by mail or chat; the password travels another way.'),
  A('offer-to-device', 'seal', 'INS·Figure', 'spec', 'partly', 'hybrid', ['keys/ins-figure/welcome.mjs', 'PROTOTYPE'],
    'A join link sealed to the new person\'s own device key, so a mailbox that carries it cannot read it.', 'A prototype, tested against a stand-in mailbox and never against a real provider.'),
  A('offer-beside', 'seal', 'INS·Figure', 'spec', 'built', 'channel', ['keys/ins-figure/beside.mjs', 'sameSas'],
    'A device shows a code (a QR) for another beside it; the key is in the code and a short code compared by eye authenticates it.', 'No network is touched. The code carries the key in the clear: as safe as the room.'),
  A('carry-beside', 'seal', 'INS·Figure', 'nominated', 'partly', 'channel', ['keys/ins-figure/beside-carry.mjs', 'other ways to carry a beside code'],
    'A tap or a chirp carries the same code between two devices that are next to each other.', 'The carrier delivers bytes and never trust; the short code still has to be compared.'),
  A('offer-bearer-link', 'seal', 'INS·Figure', 'spec', 'built', 'channel', ['engine.mjs', 'eodb-join:'],
    'A link that carries the space key, for whoever holds it.', 'Typed gap (QUANTUM.md): a link sent over a recorded channel hands the key to a future adversary. It is not single-use.'),
  A('mail-key', 'seal', 'INS·Figure', 'declared', 'built', 'hybrid', ['keys/ins-figure/pim-seal.mjs', 'pim-key+'],
    'A key for mail, calendar and contacts that only the person\'s own devices hold, even in a space whose link leaked.'),
  A('workspace-seal', 'seal', 'INS·Figure', 'nominated', 'built', 'symmetric', ['keys/ins-figure/agent-seal.mjs', 'AES-GCM'],
    'What the agent writes into its workspace is stored as ciphertext.'),
  A('stream-seal', 'seal', 'INS·Figure', 'nominated', 'built', 'forgery', ['keys/ins-figure/live-crypto.mjs', 'PBKDF2'],
    'A live stream is sealed chunk by chunk under a key made from a password; each chunk is signed so a relay can check it without the password.', 'The seal is symmetric; the chunk signature is ECDSA P-256.'),
  A('form-seal', 'seal', 'INS·Figure', 'nominated', 'built', 'hybrid', ['forms.mjs', 'export async function sealReply'],
    'A visitor\'s answer is sealed in their browser to the form\'s public key (X-Wing, "xw1." and hex), so the inbox holds ciphertext.', 'Hybrid since 2026-12-22 (PQ-FOLD-2026-12-22.md, F3): the P-256 seal is deleted. A standalone form page loads the key-exchange code from https://foldbase.org/vendor/pharos/vendor/noble-pq/hybrid.js when it first seals, so it needs that address to serve the file with cross-origin access; not tested against the real site, and if it cannot, the page does not send the answer.'),
  A('recover-from-route', 'seal', 'INS·Figure', 'nominated', 'built', 'symmetric', ['keys/ins-figure/recovery.mjs', 'PBKDF2'],
    'The device that has a space writes one more object to a route: its full-access share link locked under a passphrase, so a new device can open the space from the route.', 'The strength is the passphrase\'s: anyone who gets the object can try passphrases offline. The 600,000 PBKDF2 rounds are a stated default, not measured (its header says so: a typed gap under nexus rule 13).'),
  A('merge-password', 'seal', 'INS·Figure', 'nominated', 'built', 'hybrid', ['keys/ins-figure/merge-auth.mjs', 'export '],
    'A new device proves it was given the Foldbase password (or its recovery key) to a device that has it, over the link between them, and only then is it sent the way in. The password is never sent.', 'OPAQUE (vendored, @serenity-kit/opaque) for the password, and X-Wing for the key the way in is sealed under, so a recording needs both broken. OPAQUE itself is not post-quantum: a quantum attacker who takes part at the time could guess the password.'),
  A('add-typed', 'seal', 'INS·Figure', 'nominated', 'built', 'hybrid', ['keys/ins-figure/pair-typed.mjs', 'export async function welcome'],
    'A device being added shows six figures, typed into the one that has the data, and the person signs in on it with the Foldbase password; the way in is sealed under the key those two checks end with.', 'Both checks are merge-auth.mjs\'s, so what is said of merge-password holds here. The device that has the data counts the password tries.'),
  A('meet-by-voice', 'seal', 'INS·Figure', 'nominated', 'built', 'hybrid', ['keys/ins-figure/meet.mjs', 'export async function host'],
    'Somebody is invited by voice: a number said, typed into a Foldbase they opened themselves, and six figures read back. The way into the talk is made only after both were right.', 'Both checks are merge-auth.mjs\'s, so what is said of merge-password holds here: a quantum attacker who takes part at the time could guess the number. It does not keep out a page that only looks like Foldbase, if the person types the number there.'),
  A('pq-cosign', 'seal', 'INS·Figure', 'nominated', 'partly', 'forgery', ['keys/ins-figure/pq-sign.mjs', 'export function cosign'],
    'A second signature on a signed batch, by an ML-DSA-65 key, so that a batch counts as signed only when both the Ed25519 one and this one check.', 'The primitive and its rules are built and tested (test/pq-sign.test.mjs); the engine does not make or ask for it, so the forgery class is still open. The header of pq-sign.mjs says what is missing.'),
  A('held-receipt', 'seal', 'INS·Figure', 'nominated', 'built', 'forgery', ['peers-first.mjs', 'self.sign(receiptText'],
    'A device signs that the changes named are in its saved log, so the other devices of its space can leave them out of a relay or a mailbox. Only a device\'s own signature speaks for that device: a member passes it on and cannot make it.'),
  A('introduce-direct', 'seal', 'INS·Figure', 'nominated', 'partly', 'forgery', ['peers.mjs', 'm.sig = self.sign('],
    'Two devices of one space meet directly: each introduction is sealed under the space key, SIGNED by the device making it, and accepted only from a device that holds a grant.', 'Read from the header and the signing lines. The channel after the meeting is the browser\'s DTLS and was not examined, and the body of this 31 KB module was not read.'),
  A('leave-introduction', 'seal', 'INS·Figure', 'nominated', 'built', 'forgery', ['nostr.mjs', 'schnorr'],
    'An introduction sealed under the space key is left on a Nostr relay under a throwaway Schnorr key, so two devices can find each other where there is no relay of their own.', 'The signature authenticates the relay event only; the payload is sealed symmetrically, so a forged event holds no space key (its header).'),
  A('pair-devices', 'provision', 'INS·Figure', 'declared', 'built', 'forgery', ['hyphae/kinds.mjs', "'acct-pair+'"],
    'Two of a person\'s devices sign that they are the same person (the pair record).'),
  A('found-account', 'provision', 'INS·Pattern', 'declared', 'partly', 'forgery', ['keys/ins-pattern/account-store.mjs', 'export function createAccount'],
    'A person\'s devices become one account: the first device founds it in a space of its own that only their devices belong to, and the others are added by it (the Convener, hyphae/account.mjs).', 'Not built: a team of different people. If the first device is lost before a second is marked, only a recovery phrase brings the account back.'),
  A('sign-in-with-key', 'provision', 'INS·Pattern', 'nominated', 'built', 'symmetric', ['keys/ins-pattern/keylogin.mjs', 'foldbase-keylogin/box/1'],
    'A person\'s own 32-byte secret (what a passkey gives back, or a recovery key) makes, by two separate SHA-256 steps, where their list of spaces is kept on a relay and the lock on each entry, so no account exists anywhere.', 'It cannot be reset: lose every passkey and recovery key and nobody can open the list (its header).'),
  A('private-ratchet', 'seal', 'INS·Pattern', 'nominated', 'partly', 'symmetric', ['keys/ins-pattern/private-ratchet.mjs', 'export async function makeRatchet'],
    'One device keeps a private state that moves one way: each step hashes the next state from the last and what happened, and the old one is erased. A message key, a one-way scope key to hand over, and a separate perturbation key come from it; the state is stored sealed under a key made from the device\'s own root.', 'Partly: only the ratchet and the scope derivation exist (PRIVATE-RATCHET.md claims R1, R2, R7). Merge, shared ratchet, out-of-order windows, and any wiring into the engine are not built. Erasure in a store is only as real as the platform\'s storage.'),
  A('recovery-phrase', 'seal', 'INS·Pattern', 'declared', 'built', 'symmetric', ['keys/ins-pattern/account-recovery.mjs', 'makeRecovery'],
    'A written phrase of 160 bits that brings the account back after every device is lost (opt-in).'),
  // ---- SEG: cut ---------------------------------------------------------------------------------------------------------------------------------------------------------
  A('agent-gate', 'seal', 'SEG·Ground', 'nominated', 'partly', 'none', ['keys/seg-ground/agent-gate.mjs', 'export function makeGate'],
    'What an outside agent is shown is cut at the edge: sealed (counts only) or gated (names replaced by stand-ins, free text withheld).', 'Pseudonymised is not anonymised: a stand-in still says "the same one again". Free text is withheld unless the owner opens the field, because no reader is wired to find names inside it (nexus rule 8). A value goes out as plain only when its SHAPE is its type\'s (a name sitting in a date field is withheld), and an error reaches an outside agent only as words the gate wrote, never the system\'s own (folder paths, file names). test/gate-falsify.test.mjs and gate-falsify-wire.test.mjs try to break each of these and are themselves checked against gates that are wrong on purpose. One audit row per call, holding no values, is kept in memory for the session.'),
  A('destroy-own-keys', 'seal', 'SEG·Ground', 'nominated', 'built', 'none', ['engine.mjs', 'async killSelf'],
    'A device destroys its own keys for good ("dead": irreversible), or only withdraws (reversible).'),
  A('delete-for-good', 'seal', 'SEG·Figure', 'spec', 'built', 'symmetric', ['keys/seg-figure/sealed.mjs', 'objkey:'],
    'A stored file has a key of its own; deleting it for good is destroying that key.'),
  A('shred-at-a-place', 'seal', 'SEG·Figure', 'nominated', 'built', 'symmetric', ['keys/seg-figure/file-record.mjs', 'export function fileRecords'],
    'A file is sealed under a key of its own, and that key sits at each place in a small record; deleting the file for good removes the record, and what is left there no longer opens with the space key.', 'It takes nothing back from whoever opened the file, was sent a link to it, or copied the record first. A place that cannot remove anything keeps the record, and so does one that was away.'),
  A('split-root', 'seal', 'SEG·Figure', 'nominated', 'partly', 'symmetric', ['keys/seg-figure/root-split.mjs', 'export async function splitRoot'],
    'A device root is split k of n across an account\'s own devices (Shamir, hyphae/vault.mjs) with a public hash as a check value, so any k open it, fewer than k learn nothing whatever is computed, and a changed share is a named refusal and not a wrong root. It refuses k of 1 and takes no caller-chosen randomness.', 'Partly: the math and the wrapper, tested (PQ-FOLD-2026-12-22.md, F4). No device keeps a share, no share is wrapped to another device\'s key, and no one has chosen k and n. Information-theoretic below k, so the one act here a quantum computer cannot help against.'),
  A('split-key', 'seal', 'SEG·Figure', 'nominated', 'partly', 'symmetric', ['hyphae/vault.mjs', 'export function split'],
    'A key split k-of-n so that fewer than k shares tell nothing (Shamir over GF(2^8)).', 'Built and tested. Since 2026-12-22 keys/seg-figure/root-split.mjs imports it (the root split); no device or engine path calls that, so no vault space exists yet.'),
  A('remove-device', 'provision', 'SEG·Figure', 'spec', 'built', 'none', ['engine.mjs', 'removeDevices'],
    'Cuts one device off, and gives the devices that stay a new key.'),
  A('cut-person', 'provision', 'SEG·Pattern', 'spec', 'partly', 'none', ['engine.mjs', 'async prune('],
    'Removes a person and everything they brought in, at once (the Pruner).', 'Only the founder of a pocket can do it; a guest gets NOT_FOUNDER (a typed gap in the test).'),
  // ---- CON: link --------------------------------------------------------------------------------------------------------------------------------------------------------
  A('add-route', 'provision', 'CON·Ground', 'spec', 'built', 'none', ['engine.mjs', 'addLocalRoute'],
    'Makes a place reachable that a browser cannot reach alone.'),
  A('add-device', 'provision', 'CON·Figure', 'spec', 'built', 'none', ['engine.mjs', 'async share('],
    'Gives one new device its way into the space (the grant).'),
  A('share-login', 'seal', 'CON·Figure', 'nominated', 'partly', 'hybrid', ['keys/con-figure/login-grant.mjs', 'export async function grantLogin'],
    'The owner\'s device offers a saved login to another device of the space: by default the owner\'s device keeps the secret and makes the call for it (the other device sends a sealed request, gets a sealed answer, and can be stopped with one retract); or, only after a warning is acknowledged, the secret itself is sealed to it. A random capability sealed to the recipient\'s device key, not a writer name, says who may spend the offer.', 'Partly: the module and its tests (PQ-FOLD-2026-12-22.md). Only the device that made the space can offer, for now; no page uses it; two tabs of the owner may both answer one call; the owner\'s device must be open and online; a device given the secret keeps it whatever is revoked.'),
  A('read-grants', 'provision', 'CON·Pattern', 'nominated', 'partly', 'none', ['keys/con-pattern/grants-of.mjs', 'export function grantsOf'],
    'One reading of every grant in force in a space, in one shape (who, which things, what rights, until when, from whom): the capabilities the engine has verified, and the login offers. Read only. It is the \'view over the grant links, not new data\' that cube-roles.md gives this cell.', 'Partly (SHARING-MODEL-2026-12-22.md, S1): it lists what is in force and nothing taken back; no screen uses it; each row also says whether the grantee is one of the maker\'s own devices (`mine`, the maker\'s verified mark, not a capability); it does not yet replace the account\'s own membership map (`map-membership`), which is stage S4.'),
  A('wrap-to-device', 'seal', 'CON·Figure', 'nominated', 'built', 'hybrid', ['keys/con-figure/pq-wrap.mjs', 'export async function wrapKey'],
    'Seals the space key to one device\'s published key: the key half of a grant.'),
  A('own-devices', 'seal', 'CON·Figure', 'nominated', 'built', 'hybrid', ['keys/con-figure/own-list.mjs', 'export '],
    'The list of a person\'s own devices, sealed so only those devices open it. The entry does not say whose keys it is wrapped to.', 'Others see that an entry was made, when, and by which device.'),
  A('bind-passkey', 'seal', 'CON·Figure', 'nominated', 'built', 'symmetric', ['keys/con-figure/passkey.mjs', 'async function lockingKey'],
    'A passkey that gives back the same 32 bytes (WebAuthn prf) locks a space\'s password on this device, so the person opens it with a fingerprint, a face or a security key.', 'The password still works, and a passkey belongs to the web address it was made on (its header).'),
  A('pin-pq-key', 'provision', 'CON·Figure', 'nominated', 'partly', 'forgery', ['keys/ins-figure/pq-sign.mjs', 'export function pinned'],
    'The first post-quantum key a verifier sees for a device is pinned; a later one is taken only if the pinned key signed it, and two successors are a fork the owner settles.', 'Trust on first use: a forger who has the machine BEFORE the first sight can pin their own key. Not wired (see pq-cosign).'),
  A('bind-node', 'provision', 'CON·Figure', 'nominated', 'built', 'forgery', ['keys/con-figure/account-pockets.mjs', 'bindNode'],
    'A device binds the node key it uses in one pocket to its own device key, once per pocket.'),
  A('map-membership', 'provision', 'CON·Pattern', 'declared', 'partly', 'none', ['hyphae/commons.mjs', 'Cartographer'],
    'Keeps a picture of who is linked to whom across pockets (the Cartographer).', 'Shows the devices and places this device knows of, not who can reach whom (node-roles-data.mjs).'),
  // ---- SYN: join --------------------------------------------------------------------------------------------------------------------------------------------------------
  A('join-spaces', 'provision', 'SYN·Ground', 'spec', 'partly', 'forgery', ['hyphae/splice.mjs', 'export function joined'],
    'Two pockets become one by an agreement both founders sign, over two logs that stay two (the Splicer).', 'Not built: a device of one pocket asking to join the other from inside it.'),
  A('joined-read', 'provision', 'SYN·Ground', 'nominated', 'partly', 'hybrid', ['splice-keys.mjs', 'export async function reconcile'],
    'After two founders have agreed, each gives the other pocket\'s devices a view-only link to its own, sealed to one device and signed by the founder, and takes it back with a key change when that device is removed there.', 'No screen runs it. A removal reaches the other pocket when that pocket\'s founder device next runs its round.'),
  A('fold-ratchet', 'seal', 'SYN·Pattern', 'nominated', 'partly', 'symmetric', ['keys/syn-pattern/fold-ratchet.mjs', 'export async function foldState'],
    'Several devices\' shared ratchet state is a fold of the log: each entry id moves it, in one canonical order (parents first, concurrent entries by id), so two devices holding the same entries hold the same key with no message between them. A checkpoint of a prefix that cannot be overtaken lets the earlier state be erased, and a device handed only a checkpoint holds nothing from before it.', 'Partly: a pure module over { id, parents }, tested on synthetic entries only (PQ-FOLD-2026-12-22.md, F1). Not wired to the real log\'s entries, to erasure on a device, or to sealing a message. That every future entry will descend from a checkpoint\'s tips is the caller\'s guarantee.'),
  // ---- DEF: say what holds ----------------------------------------------------------------------------------------------------------------------------------------------
  A('agent-lease', 'provision', 'DEF·Pattern', 'spec', 'partly', 'none', ['keys/def-pattern/agent-lease.mjs', 'export function grant'],
    'The owner lends an outside agent a purpose-bound, expiring, revocable lease: which tools it may call, which fields and files are opened to it, until when. A revoke is a new line, never an edit.', 'owner-authority.md designs leases. This one is a prototype kept as a file, not a signed entry in the log, so the owner\'s other devices do not see it. No expiry has a default: the owner chooses one or no lease is made. A lease can be narrowed (a new line that supersedes it) and never widened except by a new grant.'),
  A('relay-pass', 'seal', 'DEF·Ground', 'spec', 'built', 'symmetric', ['keys/def-ground/box.mjs', 'PASS_HEADER'],
    'Who may touch what on a blind relay: each space has its own box, opened by a pass made from the space key for one relay address.'),
  A('set-rules', 'provision', 'DEF·Ground', 'spec', 'built', 'none', ['engine.mjs', 'FOUNDER_ONLY'],
    'The founder sets who may add people and what each may do.', 'Declared DEF·Figure in hyphae/kinds.mjs (`rule=`): see the findings.'),
  A('publish-wrap-key', 'seal', 'DEF·Figure', 'declared', 'built', 'hybrid', ['engine.mjs', "kind: 'box-key'"],
    'A device says in a signed entry which key to wrap to.'),
  // ---- EVA: test --------------------------------------------------------------------------------------------------------------------------------------------------------
  A('settle-revoke-clash', 'provision', 'EVA·Ground', 'spec', 'partly', 'none', ['hyphae/account.mjs', 'two nodes revoke each other'],
    'Two nodes revoke each other at once: nobody can tell which was right, so both are out.', 'Typed gap in the file: the way back is a recovery node, which exists only if the person made one.'),
  A('open-object', 'seal', 'EVA·Figure', 'nominated', 'built', 'symmetric', ['keys/ins-figure/envelope.mjs', 'export async function open'],
    'Opening an object tests it against its key and its name, and refuses what does not fit.'),
  A('verify-entry', 'seal', 'EVA·Figure', 'spec', 'built', 'forgery', ['engine.mjs', 'okSet'],
    'Checks that a change really came from who it says (the signature) and that its signer was allowed.'),
  A('check-lease', 'provision', 'EVA·Figure', 'nominated', 'built', 'none', ['connect/leased.mjs', 'export async function leasedCall'],
    'Every call an outside agent makes through the tool door (MCP, the HTTP API, the CLI) is checked against its lease first: live, not revoked, tool allowed. Then the answer goes through the gate.', 'The lease file is read again at each call, and a deleted or unreadable one refuses. A call with no lease file behaves as before: making a lease mandatory for a non-local provider is the owner\'s call.'),
  A('prove-membership-nearby', 'seal', 'EVA·Figure', 'nominated', 'built', 'symmetric', ['nearby.mjs', "name: 'HMAC'"],
    'Before two phones beside each other exchange anything, each shows it holds the space key (an HMAC over both sides\' fresh random numbers).', 'It encrypts nothing: the link is plain text and every object is sealed by the engine before it leaves (its header). Read from the header; the body was not read.'),
  A('compare-code', 'seal', 'EVA·Figure', 'nominated', 'built', 'none', ['keys/ins-figure/welcome.mjs', 'deviceCode'],
    'Two people compare a short code for a device by eye or by voice.', 'The code hashes the device\'s public key and its box key, so a changed box key stops matching every code already compared.'),
  A('pin-history', 'seal', 'EVA·Pattern', 'nominated', 'partly', 'symmetric', ['keys/eva-pattern/pin-head.mjs', 'export async function pinOf'],
    'A device keeps the ids of the tips of a history it holds whole (entry ids are SHA-256 over the whole entry, parents included), and refuses any history that lacks them: rewriting the past then needs a hash second preimage, not a forged signature.', 'Partly: the pure module (PQ-FOLD-2026-12-22.md, F2) and, since 2026-12-22, one use: a device link and the own link carry the id of the invite entry their maker wrote, and a joining device reports pending, verified, incomplete or damaged against it (engine report().share.pin). It covers history up to that entry only; the other link makers (scoped share, mirror, assistant, sponsor) do not carry a pin yet; the real `head=` entry is still a piece number; nothing blocks on a pin that never verifies, the report only says so.'),
  A('agree-on-head', 'seal', 'EVA·Pattern', 'spec', 'partly', 'forgery', ['witness.mjs', 'head='],
    'A device records what it has already read of each writer, and says when a place no longer holds a piece it read (the Witness).', 'A signed head= entry would cover a whole prefix with one signature: the cheap place for a post-quantum signature (QUANTUM.md). pq-cosign is the primitive for it and is not wired.'),
  // ---- REC: change the frame --------------------------------------------------------------------------------------------------------------------------------------------
  A('change-rules', 'provision', 'REC·Ground', 'spec', 'built', 'none', ['engine.mjs', "'dev='"],
    'The founder changes who may do what, from now on.'),
  A('lock-one', 'seal', 'REC·Figure', 'spec', 'built', 'hybrid', ['hyphae/reseal.mjs', 'LOCK_KIND'],
    'One object is locked again for the readers named on a card, without changing the space key (the Resealer).', 'node-roles-data.mjs still says this cell is a gap: see the findings.'),
  A('add-password', 'seal', 'REC·Figure', 'nominated', 'built', 'symmetric', ['vendor/pharos/browser-store.mjs', 'addPassphrase'],
    'A space saved without a password gets one where it is: everything it keeps on this device is sealed again under keys made from the password (PBKDF2), and the device key kept beside it is deleted with the copies it opened. One switch decides; a stop before it changes nothing, a stop after it is finished by the next open.', 'What the browser\'s own storage keeps of deleted records until it compacts is out of reach (an overwrite is not an erasure), and a password the device remembers is kept as the device key was (stay-unlocked). Why it is needed: on 2026-12-14 (exploratory, one run) the raw bytes of a key the browser will not export were read from Chromium\'s IndexedDB files.'),
  A('rotate-era', 'seal', 'REC·Pattern', 'nominated', 'built', 'hybrid', ['keys/rec-pattern/eras.mjs', 'export function keepEras'],
    'On a schedule, the founder\'s device makes a new key for new pieces of the log to be wrapped under, and leaves it for each admitted device, wrapped to that device\'s key. Nothing already stored is sealed again.', 'The interval is hand-set (a typed gap). It takes nothing back, it is not forward secrecy, and it happens only while the founder\'s device is opened.'),
  A('rekey-group', 'seal', 'REC·Pattern', 'spec', 'built', 'hybrid', ['engine.mjs', 'rotateKeys'],
    'Gives every device that stays a new space key after someone leaves, or when the founder rotates it.', 'The `rekey` entry is woven at DEF·Figure, not REC·Pattern: see the findings.'),
];

/** an empty cell is a typed gap, with its reason. kind: 'not-built' (a document says what it would be), 'none-found' (looked, nothing; the stamp is 2026-12-14), 'by-design' */
export const GAPS = {
  'SYN·Figure': { kind: 'none-found', why: 'Merge two key changes made at the same time (the spec\'s "settlement when it merges the held heads"). `followRekey` in engine.mjs takes the first rekey entry in the log that names the key the device holds and carries the root\'s signature; no code that reconciles two was found. Examined 2026-12-14: the root seed is made by one device (`seedOf(\'root-seed\')`) and nothing outside tests copies it, and `removeDevices` and `rotateKeys` refuse a guest, so two rekeys from one key would need the founder to race itself (two tabs). That was not reproduced, so no tie-break was added: a change to key-following that nothing shows to be needed cannot be shown to fix anything.' },
};

/** the modules moved into app/keys/<cell>/, and why each is in that cell (the folder is the cell: the test checks that every act that points into a folder is in that cell) */
export const MOVED = {
  'eva-pattern': { 'pin-head.mjs': 'it holds a history to the tip ids a device recorded' },
  'syn-pattern': { 'fold-ratchet.mjs': 'it composes several devices\' shared ratchet state from the log they hold' },
  'con-pattern': { 'grants-of.mjs': 'it reads every grant in force as one list' },
  'con-figure': { 'login-grant.mjs': 'it offers one saved login to one device', 'pq-wrap.mjs': 'it binds one key to one device', 'account-pockets.mjs': 'it binds a device to a node in one pocket', 'passkey.mjs': 'it binds one passkey to one space on this device', 'own-list.mjs': 'it ties a person\'s devices to each other, under seal' },
  'ins-figure': {
    'envelope.mjs': 'it makes one sealed object', 'link.mjs': 'it makes an offer under a password', 'welcome.mjs': 'it makes an offer sealed to a device', 'beside.mjs': 'it makes an offer shown on a screen',
    'beside-carry.mjs': 'it carries that offer', 'pim-seal.mjs': 'it makes the mail key', 'agent-seal.mjs': 'it makes the agent\'s sealed files', 'live-crypto.mjs': 'it makes a sealed stream chunk',
    'pair-typed.mjs': 'the code typed one way when a device is added, and the sign-in after it: the way in, sealed for that one device',
    'meet.mjs': 'it makes the key a talk between two people begins under, from a number said and figures read back',
    'merge-auth.mjs': 'it makes the key a new device\'s way in is sealed under, from a password both ends know',
    'recovery.mjs': 'it makes one object that holds the share link under a passphrase', 'pq-sign.mjs': 'it makes a second signature on one signed batch (and checks it, and pins the key that made it: ALSO)',
  },
  'seg-figure': { 'sealed.mjs': 'it cuts one file for good by destroying its key', 'file-record.mjs': 'it cuts one file at a place by removing the record that holds its key', 'root-split.mjs': 'it cuts a device root into shares so that no one device holds it' },
  'def-ground': { 'box.mjs': 'it says who may touch what on a relay' },
  'ins-ground': { 'agent-key.mjs': 'it makes the workspace key' },
  'sig-ground': { 'agent-want.mjs': 'it says what an outside agent wants of the whole space' },
  'sig-figure': { 'stay.mjs': 'it keeps one password so one device need not ask again', 'login-use.mjs': 'it reads who used a shared login and when' },
  'sig-pattern': { 'key-age.mjs': 'it keeps the record of how long the group\'s key has been held', 'auto-rotate.mjs': 'it keeps the record of when the key last changed and what holds the next change', 'lease-ablate.mjs': 'it keeps the record of what a pattern of use turned on, so the rest can be closed', 'rekey-rhythm.mjs': 'it keeps the record of when the founder changed the key, and whether that is a rhythm' },
  'seg-ground': { 'agent-gate.mjs': 'it draws the edge of what an outside agent sees of the whole space' },
  'def-pattern': { 'agent-lease.mjs': 'it delegates a bounded part of the owner\'s authority to an outside agent' },
  'rec-pattern': { 'eras.mjs': 'it changes the key the group wraps new writing under, on a schedule' },
  'ins-pattern': { 'account-store.mjs': 'it founds the account (and also shares its space with the person\'s devices: a second cell, CON·Figure)', 'account-recovery.mjs': 'it makes the way back for a whole account', 'keylogin.mjs': 'it makes a person\'s way in from one secret, with no account', 'private-ratchet.mjs': 'it keeps one device\'s private state, moved one way and erased behind it' },
};

/** a moved module also holds acts in another cell: the folder is its main cell and these are the others. A module that does two things is shown, not hidden. */
export const ALSO = {
  'keys/ins-figure/envelope.mjs': ['EVA·Figure'],      // seal makes (INS·Figure); open tests (EVA·Figure): the cipher pair is one pure module
  'keys/ins-figure/welcome.mjs': ['EVA·Figure'],       // the offer (INS·Figure) and the short code compared for a device (EVA·Figure)
  'keys/ins-figure/pq-sign.mjs': ['CON·Figure'],       // the second signature (INS·Figure), its check, and the pin of the key that made it (CON·Figure)
};

/** an act that is placed on the cube and whose file is NOT in keys/, and why it stays where it is */
export const STAYS = {
  'engine.mjs': 'hosts the acts of most cells (see each `where`); splitting it is the extraction hyphae/SEAM.md plans, not done here',
  'net.mjs': 'mixes the transport of a space with sealing (envelope use, file keys): an extraction candidate, not moved',
  'relay.mjs': 'the blind relay, imported by about ninety files (89 counted 2026-12-14, tests included): a move would touch every deploy path; the act is mapped where it stands',
  'forms.mjs': 'the form builder and the sealing of its answers are one file: split before moving (form-seal is a typed quantum gap)',
  'witness.mjs': 'about what was read, not about a key: its place in a key map is the signed head, so the act is mapped and the file left',
  'connect/leased.mjs': 'the lease at the tool door: it belongs beside connect/tools.mjs that calls it, which is the single choke point of the MCP server, the HTTP API and the CLI',
  'peers.mjs': 'a transport (the direct route); the introduction act is mapped where it stands and the module is imported by the page and the engine',
  'peers-first.mjs': 'the policy of the sync pass for what waits for connected devices; its one signature is the receipt, mapped where it stands beside the engine that asks for it',
  'nearby.mjs': 'a transport (a phone beside this one); the membership proof is mapped where it stands',
  'nostr.mjs': 'a transport (an introduction on a relay); the act is mapped where it stands',
  'hyphae/': 'the Hyphae library is its own boundary (hyphae/SEAM.md and its seam test); its modules carry their own cell in a header or a kind and are mapped where they stand',
  'vendor/pharos/': 'vendored, never edited',
};

/** modules in app/ that use a cipher, a key derivation or a signature and are NOT placed by an act above. The list is a ratchet: the test finds the same set by reading app/ and fails if it grows or shrinks. */
export const UNPLACED = {
  'gmail-keep.mjs': 'seals the mail kept on this device, so that Mail opens at once, with AES-GCM under a key held in this Foldbase\'s sealed settings; signing out removes the key and what was kept',
  'once.mjs': 'not placed: sealed names and bytes for once-only job claims kept as write-once objects on a relay; it opens nothing of a space and signs nothing',
  'own-model.mjs': 'not placed: it seals one thing, the person\'s own model keys, under a non-extractable key of this browser; it opens nothing of a space and signs nothing',
  'accounts.js': 'per-account browser storage; cell uncertain: reading needed',
  'commons-immune.mjs': 'the commons security family (commons-*.mjs); the commons is mapped as one act (map-membership), its suite is not read here',
  'commons-security.mjs': 'the commons security family; not read here',
  'connect.mjs': 'the link between two nodes, the steps to merge them, and the keys one person\'s devices share in it (HMAC of a secret they all hold), made from keys/ins-figure/merge-auth.mjs and keys/con-figure/own-list.mjs, no cipher of its own; no cell chosen',
    'find.mjs': 'the public list of people who asked to be found: a key made for one entry signs it, and a request is sealed to the key beside it by pq-wrap.mjs. The signature is ECDSA P-256, so a quantum attacker could change an entry, and not read a request',
  'folders.mjs': 'shared folders: each a small Foldbase with a key of its own, opened through the engine; the keys one person\'s devices share in it are an HMAC of a secret they all hold; no cipher of its own; no cell chosen',
  'connect-copy.mjs': 'hands one table, page or file across a link, and re-seals a file for the other end through the engine; no cipher of its own; no cell chosen',
  'connect/session.mjs': 'the key of a folder on this computer, locked with the person\'s words (scrypt, AES-GCM); no cell chosen: reading needed',
  'connect/api.mjs': 'a space over HTTP behind `foldbase serve`; its tokens are not read here',
  'doc-link.mjs': 'a document\'s link: one page sealed and signed for whoever holds the link; no cell chosen: reading needed (header read only)',
  'pairs.mjs': 'talks between two people: invites, messages and receipts sealed under a secret only those two hold, agreed through a one-time key (pq-wrap.mjs); and a new secret when a device is taken out, sealed to a key each side made for that talk alone and signed with another (P-256); no cell chosen yet',
  'mesh-seal.mjs': 'messages and changes between two Foldbases over a MeshCore radio: keys from HKDF over X25519 (classical only: a recorded copy opens later) or, for a known person, over the secret of their private talk; HMAC-SHA256 cut to 8 bytes and AES-256-CTR (after a handshake 5 of the 8 are over what is sent and 3 over the words, and both handshakes are in the keys); no ratchet; the first key that comes by radio is believed; no cell chosen',
  'engine.mjs': 'placed: see STAYS',
  'google-key.mjs': 'the person\'s own Google app key on its way to their other devices: sealed on the device under a key the browser will not give out, and on the way as a pairing drop or a locked file in their own mailbox; no cell chosen',
  'passkey-door.mjs': 'a passkey\'s secret, used in the person\'s browser and sealed (X-Wing, pq-wrap.mjs) to the desktop app that asked; no cell chosen: reading needed',
  'home-line.mjs': 'a person\'s own computer as their way out: fresh X25519 keys, signed by each device\'s account key, then AES-GCM over the relay; no cell chosen: reading needed',
  'forms-matrix.mjs': 'public forms over Matrix; Matrix\'s own crypto and the form seal (form-seal): reading needed',
  'forms.mjs': 'placed: see STAYS',
  'immune-bench.mjs': 'a bench that signs with real keys; not a key act',
  'ipfs-carrier.mjs': 'a transport (IPFS): it seals only which IPFS program each of a space\'s own computers runs, under a key made from the space\'s secret, and makes the key of the space\'s IPNS name; the pieces are sealed before they get here; no cell chosen',
  'ipfs-circle.mjs': 'what the devices of a shared space tell each other (where their IPFS program is, the key they hold locked pieces under): signed and checked with the device key through engine.mjs signStatement and videoAuth, no cipher or key of its own; no cell chosen',
  'locked-page.mjs': 'a public page whose key can be withdrawn: the page sealed under a key of its own, which the person\'s own server hands out only while they allow it; no cell chosen: reading needed',
  'work-net.mjs': 'the messages of the work queue between the person\'s own devices: sealed by net.mjs under a key made from the space\'s, signed by the device; no cipher of its own; no cell chosen',
  'work-keep.mjs': 'the jobs a device holds, on its own disk while they last: AES-256-GCM from node:crypto under a key made from the device\'s own (engine.jobKey); no cell chosen',
  'inbox-storage.mjs': 'storage a person already has, as a place to keep things (a carrier): cell uncertain, reading needed',
  'infer-seal.mjs': 'a sealed model request and its reply, made from keys/con-figure/pq-wrap.mjs and keys/seg-figure/sealed.mjs, no cipher of its own; no cell chosen',
  'live-publish.mjs': 'the sending side of a sealed stream; the act is stream-seal and its shared code is keys/ins-figure/live-crypto.mjs',
  'live-viewer.js': 'the viewing side of a sealed stream; same act (stream-seal)',
  'media.mjs': 'the introduction between two devices for video playback: signed and checked with the device key through engine.mjs videoAuth, no cipher or key of its own; no cell chosen',
  'messages-ui.js': 'page glue: hands the recovery key a person typed to the Matrix client (matrix-chat.mjs), which checks it; not a key act of its own',
  'nearby.mjs': 'placed: see STAYS',
  'net.mjs': 'placed: see STAYS',
  'others-meet.mjs': 'the introduction between two devices that do not know each other: a WebRTC offer and answer sealed (AES-GCM) under a secret of two throwaway keys; no cell chosen: reading needed',
  'shards.mjs': 'a sealed piece locked once more, all or nothing, and split (AONT-RS): the key is a hash of the space\'s own and the whole piece, is used for that piece alone, and lies in the shards themselves, so that fewer than are needed give nothing even to who has the space key; others-place.mjs uses it',
  'others-place.mjs': 'a transport (sealed pieces on the devices of strangers, or of people the person knows): a seal, names and a pass of its own for each holder, over what is sealed already, under a key made from the space key; the act is the relay box\'s and is mapped there',
  'nostr-shelf.mjs': 'a transport (sealed pieces on a public relay): its own seal over what is sealed already, under a key made from the space key and a secret told in the log; the act is the relay box\'s and is mapped there',
  'nostr.mjs': 'placed: see STAYS',
  'peers.mjs': 'placed: see STAYS',
  'peers-first.mjs': 'placed: see STAYS',
  'people.js': 'page glue that opens what the mail key sealed (pim-seal); not a key act of its own',
  'connect/keeper.mjs': 'makes one key from the space\'s own for each lease, so that two assistants never get the same stand-in; keeps a lease as its hash',
  'podcast.mjs': 'an episode kept on this device: sealed in pieces (AES-GCM, each bound to its episode and place) under a key in this device\'s sealed settings, which never leaves it; no cell chosen: reading needed',
  'portal-node.mjs': 'an outside person\'s node: derives its keys and names from their own secret (PORTALS.md); no cell chosen: reading needed',
  'pulse.mjs': 'the common pulse (off by default): makes its cover objects and their names from a keyed hash, so they cannot be told from sealed objects and their names. It seals nobody\'s data; no cell chosen',
  'portal.mjs': 'outside people\'s data sealed and signed under a key they can take back (PORTALS.md); no cell chosen: reading needed',
  'release.mjs': 'verifies the signatures that approve a version of the app; it holds no key and seals nothing',
  'security-demo.mjs': 'a demonstration of the commons security suite',
  'place-delete.mjs': 'works out the keyed name a deleted file is kept under at a place, and opens its list of pieces, so the pieces can be taken away',
  'site-bundle.mjs': 'signs a published website with a key that belongs to that site, so a copy from any host can be checked: signing',
  'vaccine-make.mjs': 'the maker key of a vaccine giver (commons-vaccine): signing; reading needed',
};

/**
 * what is NOT done, and who decides. Not a to-do list: each says why it was left, and who has to choose or build it. `kind`: 'owner' (a decision, not code), 'build' (code that is missing), 'reader' (needs the reader,
 * which is another repo's), 'by-design' (the owner's own documents say it is not wanted), 'unread' (not looked at), 'audit' (needs a person outside).
 */
export const OPEN = [
  { id: 'pq-cosign-unwired', kind: 'build', what: 'The second (ML-DSA) signature is built and tested but the engine does not make or ask for it.', why: 'It needs the 32-byte seed kept with the device\'s secrets, a kind for the binding and one for the cosignature with the gate that lets them in, and the owner\'s choice of what a batch with no second signature means. Whether devices on the old build tolerate an entry kind they do not know was not examined.' },
  { id: 'lease-not-a-log-entry', kind: 'build', what: 'A lease is a file, not a signed entry in the log.', why: 'So the owner\'s other devices do not see it and cannot revoke it. owner-authority.md designs a lease as a `consent` entry in the owner\'s space, with audit on by default; this one is a file. Making it an entry needs the kind to carry this lease\'s fields and the gate to let it in, and the owner\'s say on who may lend.' },
  { id: 'gate-not-mechanical', kind: 'build', what: 'agent.mjs with no lease passes the workspace and its errors through unchanged.', why: 'Only a model on this device can be asked without a lease (ai-doors.mjs), and what is asked is recorded, not sealed. MCP, HTTP and the command line have no way in without a lease or the person (connect/keeper.mjs, test/keeper.test.mjs).' },
  { id: 'agent-credentials', kind: 'build', what: 'There is no credential an agent can be given that the app issues, scopes, reconciles across devices and ends.', why: 'A lease (connect/keeper.mjs: a hash, a mode, an end) is per agent and per computer, kept in that space\'s own sealed store, so another device does not see it. facade/apikeys.mjs issues eok_ keys with a hash, a writer, rights and an expiry, but stores them in a local file outside the log, so another device does not see them and a revoke on one does not reach the others; and the facade is a separate prototype over the pharos, not this app\'s log. A credential as signed log entries (a hash, never the secret; scope; end; superseded by a new entry) is the way the rest of the app reconciles, like infer.mjs\'s kinds.' },
  { id: 'public-data', kind: 'build', what: 'The app has no way to declare data public.', why: 'A public website built with this tool needs data that is simply public. facade/site.mjs and grant.mjs have access: public and disclosure to "*", in the facade prototype; nothing in the app\'s own log says "this table, field or page is public", so the gate would have to treat everything as private. A public declaration should be per field, never inferred, signed, revisable by a later entry, and refused by default for an identity-typed field unless acknowledged (publishing an email field publishes real addresses). Not built.' },
  { id: 'other-exits', kind: 'build', what: 'These send text to a model on the person\'s own devices and do not pass the gate: infer.mjs, infer-proxy.mjs, headless.mjs --infer-api openai, and the Ask chat.', why: 'The prompt is a string the caller assembled, and the gate cannot tell where a name sits in it (nexus rule 8). The way to make that mechanical is for these doors to accept only text the gate made, not a plain string; none does yet. extension/, desktop/ and android/ were not read.' },
  { id: 'number-identifies', kind: 'owner', what: 'A short number (under nine digits) or a date that identifies someone is released.', why: 'Shown to be released by gate-falsify.test.mjs test 7 and kept as a negative result: the type says "number" and the gate has no way to know it is a person\'s. Closing a field (a stand-in even though it is plain) is the owner\'s declaration and is not built.' },
  { id: 'free-text-names', kind: 'reader', what: 'Free text is withheld from an outside agent, not de-identified.', why: 'Finding names inside a sentence is the reader\'s work (nexus rule 8: language is read by the reader, never by a pattern). `referentsOf` is the hook and no reader is wired to it, so the safe answer is to withhold unless the owner opens the field.' },
  { id: 'key-age-limit', kind: 'owner', what: 'Nothing says when a key is old enough to change.', why: 'The measure is built (key-age), and so is a way to derive an interval from the founder\'s own key changes against a random null (rekey-rhythm). Most real spaces will have too few changes for it to say anything, and then the limit is the owner\'s to set (nexus rule 13: derived from the material, or declared a gap). The engine and the page ask for neither.' },
  { id: 'learning-not-wired', kind: 'build', what: 'Neither learner (lease-ablate, rekey-rhythm) is run by a door or a screen, and nothing applies what they propose.', why: 'The ablation needs a task battery and an outcome the owner says is what the agent is for, and it runs the task again (against a provider that is not local, that sends data out again). Its result can be applied with narrowFrom because that can only tighten; a rhythm is a proposal for the owner to adopt as a revision.' },
  { id: 'learners-trust-the-log', kind: 'build', what: 'A learner is steered by whoever can write what it reads.', why: 'rekey-rhythm reads rekey entries and trusts the engine\'s admission (only the founder can weave that kind); it checks no signature itself. A learner that read a kind a member can write could be poisoned: a value learned from it may tighten on its own and must never loosen without the owner.' },
  { id: 'forward-secrecy', kind: 'by-design', what: 'No key is deleted after use; a leaked epoch key opens what was sealed under it.', why: 'ENVELOPE.md and envelope.mjs say it in their own words: "a durable log has to stay readable, so no key is deleted after use"; not Signal\'s ratchet, not MLS\'s TreeKEM. Recorded so the map does not read as if it were missing by accident.' },
  { id: 'two-typed-lines', kind: 'owner', what: 'PBKDF2 at 600,000 rounds (recovery.mjs) and 1,000 rounds for a 256-bit secret (keylogin.mjs) are typed in.', why: 'recovery.mjs\'s own header calls the first a stated default, not measured. keylogin.mjs gives a reason for the second (the secret is 256 random bits, so a slow lock adds nothing). Neither was measured against a null here.' },
  { id: 'unread-dirs', kind: 'unread', what: 'extension/, desktop/, android/ and the site were not read for this map.', why: 'The scope is app/ (see the stamp). Their contents were not read, so they may hold acts this map does not show.' },
  { id: 'packaging-three-files', kind: 'build', what: 'Three files the command line loads are not in package.json "files": ap.mjs, atproto.mjs, matrix-shelf.mjs.', why: 'mcp-package.test.mjs fails on this since before this work (it also failed on 9feb9a5). It is not a key act and was left alone; the fix is three lines.' },
  { id: 'external-audit', kind: 'audit', what: 'No one outside this repo has reviewed any of the key design.', why: 'The design note this work began from ends the same way: it is a sound pattern, not an audited protocol. A cryptographer should review it before real people depend on it.' },
];

/** Where the map and the cube disagree with the code or with a written fact. Each says how it could be wrong. */
export const FINDINGS = [
  { id: 'rekey-cell', title: 'A re-key is woven at DEF·Figure; the spec puts re-keying a group at REC·Pattern',
    evidence: ['engine.mjs', "kind: 'rekey'"], spec: 'cube-roles.md: "REC·Pattern ... Re-key or re-interpret a whole group: a group key update after someone leaves"',
    falsifier: 'If the rekey entry is the DECLARATION of the new key (one thing, DEF·Figure) and the act of re-keying is a separate event, the code is right and the map names the act, not the entry. Changing the cell of an entry changes its bytes and signatures, so this is the owner\'s call and is not changed here.' },
  { id: 'rule-cell', title: 'A rule entry is DEF·Figure; the spec puts the capability rule at DEF·Ground',
    evidence: ['hyphae/kinds.mjs', "cell: 'DEF·Figure'"], spec: 'pharos-spec-v1.md: "Capability rule | DEF·Ground | declares who may do what in an area"',
    falsifier: 'One `rule=` entry is a single rule (a thing) and the Ground is what all of them set together; then Figure is right for the entry and the map\'s DEF·Ground names the area. Not changed here.' },
  { id: 'reseal-gap', title: 'node-roles-data.mjs says REC·Figure is a gap; hyphae/reseal.mjs is built and the engine calls it',
    evidence: ['engine.mjs', 'Reseal.lockRing'], spec: 'node-roles-data.mjs: REC·Figure "One file or note cannot be locked again on its own."',
    falsifier: 'If no person can reach the Resealer from a screen or a command (only from a test), "gap" was meant as "not a thing a person can do". reseal-space.test.mjs runs it against a real space. Not changed here: node-roles-data.mjs is the owner\'s written fact.' },
  { id: 'syn-ground', title: 'The EO coding reference calls SYN at Ground the empty cell; this repo uses it for the Splicer',
    evidence: ['hyphae/splice.mjs', 'SYN·Ground'], spec: 'cube-roles.md lists SYN·Ground ("Join two spaces") and hyphae/splice.mjs is built on it; the writing-code-in-eo reference (v0.2, a proposal) says no contract may declare it',
    falsifier: 'Two sources of the cube disagree. This map follows the repo\'s own cells.json and cube-roles.md. If the reference is right, join-spaces needs another cell (SYN·Figure is the neighbour) and the Splicer\'s header changes.' },
  { id: 'forms-quantum', title: 'Form answers were sealed with P-256, which QUANTUM.md missed at first; now X-Wing',
    evidence: ['forms.mjs', 'export async function sealReply'], spec: 'QUANTUM.md inventory (row added 2026-12-14; closed 2026-12-22)',
    falsifier: 'Closed by test/forms-pq.test.mjs and test/no-classical-kex.test.mjs (no key agreement below X-Wing in app/ or extension/). A recorded P-256 reply from before the change would still be breakable, but nothing had been published when it was made. The sealed size is larger by the key-exchange ciphertext (1,149 bytes), so the inbox\'s size bands moved with it.' },
  { id: 'form-seal-closure', title: 'The standalone form page loads the key-exchange code from a URL: a dependency, not a bundle',
    evidence: ['forms.mjs', 'sealReply.toString()'], spec: 'forms.mjs: the form is ONE self-contained page and `sealReply` is written into it as source; the key-exchange code (620,618 bytes raw in 23 files, measured 2026-12-14) is too large to write in, so the page imports it from https://foldbase.org when it first seals',
    falsifier: 'If https://foldbase.org does not serve vendor/pharos/vendor/noble-pq/hybrid.js, or serves it without cross-origin access, a standalone page cannot seal and sends nothing (it does not fall back to anything weaker). Not tested against the real site. The page also trusts that file: whoever can change it can change what a visitor\'s answer is sealed to, which is a reason to serve it from somewhere the owner controls and to pin it.' },
  { id: 'rekey-one-root', title: 'Two rekeys from one key would need the founder to race itself; none was reproduced',
    evidence: ['engine.mjs', "seedOf('root-seed')"], spec: 'the SYN·Figure gap in this map (merge two key changes made at the same time)',
    falsifier: 'A grep of app/ outside tests (2026-12-14) finds the root seed made and read in engine.mjs only and shredded on leaving, and the founder-only guards on removeDevices and rotateKeys. A path that copies the seed to a second device, or two tabs of one founder that each rotate from the same key, would make two rekeys from one key and make `followRekey` pick by log order.' },
  { id: 'vault-unwired', title: 'The split key (Shamir) is built and no device uses it',
    evidence: ['hyphae/vault.mjs', 'export function split'], spec: 'hyphae/vault.mjs header: "A VAULT space splits its key k-of-n across the person\'s own nodes"',
    falsifier: 'A grep of app/ outside test/ for the module name found no importer on 2026-12-14. Since 2026-12-22 one module imports it (keys/seg-figure/root-split.mjs), and no engine or page code calls that module. A dynamic import by a computed name would hide one.' },
  { id: 'account-store-mixed', title: 'account-store.mjs founds an account AND shares its space: two cells in one module',
    evidence: ['keys/ins-pattern/account-store.mjs', 'export function createAccount'], spec: 'EO coding reference: a part declares one contract; a module of two grains is grain-mixed',
    falsifier: 'If the sharing is only the engine\'s own save and sync (the file adds nothing of its own to it), the file is INS·Pattern alone. hyphae/README.md says the engine\'s own save and sync carry it.' },
  { id: 'gate-trusted-the-type', title: 'The gate released any string that sat in a number, date or yes/no field',
    evidence: ['keys/seg-ground/agent-gate.mjs', 'export function conforms'], spec: 'index.html commit() stores what was typed when it is not a number (isNaN(n) ? val : n); connect/data.mjs isDay reads only the first ten characters, so "2026-12-14 <name>" is a date',
    falsifier: 'Found by test/gate-falsify.test.mjs (dev, exploratory, seed 20261214, one run): 1,324 of 12,512 cells released a planted name through the eight plain types; 0 after the fix. The corpus is 7 canaries x 16 shapes x 38 types plus 4,000 seeded mixes, not every string, so a shape outside it could still pass. Checked against nine mutants of the gate (each caught) and two equivalent ones (each date and numeric check has a second guard behind it).' },
  { id: 'gate-errors-were-open', title: 'An error message was an output channel nothing gated: it carried the owner\'s folder path to a leased agent',
    evidence: ['connect/leased.mjs', 'export class Said'], spec: 'connect/session.mjs: "the copy in ${dir} is sealed with a passphrase that was not given"; mcp.mjs returned String(e.message) to the agent; agent.mjs returned the file system\'s own text to the model',
    falsifier: 'Found by test/gate-falsify-wire.test.mjs (first run, 2026-12-14): the answer was "the copy in /tmp/.../Quillfeather-sealed is sealed with a passphrase...". Now an outside agent is told words the gate wrote, or one fixed sentence; the real reason goes to the owner (stderr, onError). Wrong if an error is raised somewhere that is not under leasedCall or gateFs: the api and cli doors share callTool and were not attacked separately.' },
  { id: 'undo-restored-the-placeholder', title: 'Undoing an outside agent\'s change to a file it could not read would have written the placeholder over the owner\'s text',
    evidence: ['agent.mjs', 'const owner = fs;'], spec: 'agent.mjs run(): the "before" copy was read through the gate, so for an unopened file it was "[withheld: free text]", and the record named the agent\'s handle, not the file',
    falsifier: 'Found by test/gate-falsify-wire.test.mjs test 4 (the control showed the agent really can overwrite and edit a file it never read). The record is now made from the owner\'s own workspace. Wrong if a path reaches run() that the gate resolves to a non-string.' },
];
