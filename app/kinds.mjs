// kinds.mjs: Foldbase's entry kinds. A kind is what a log entry IS to the person (a table, a row, a file, a document, a mail, a chat): its operation name (the one the page writes), the
// kind and cell it is woven under, and how its address is made. The engine carries these without reading them: it takes this table (openSpace's `kinds`), weaves what the page appends,
// and folds nothing of its own. What Hyphae itself needs (retraction, device marks, sealed invitations, the account's records, which bytes are kept where) is in hyphae/kinds.mjs.
//
// A descriptor is { op, kind, cell, addr(body, nonce) }. `addr` makes the entry's address from its body; `nonce()` is a time and a counter, for an entry that is always new.
// Typed gap: the engine still READS some of these kinds by name (which entries hold file bytes, which are mail, which are tombstones, the tables and automations it builds): the seam
// note (hyphae/SEAM.md) lists them. This table is the part that no longer lives in the engine.
// Fields only the owner's devices may read (owner-fields.mjs says what `owners` means). `bind` is what a seal is tied to besides its field: what the value would be used against.
const jsonOf = (b) => { try { return JSON.parse(b.json) || {}; } catch { return {}; } };
const INBOX_OWNERS = { again: 'inbox=', paths: [['json', 'secret'], ['json', 'priv']], bind: (b) => `inbox|${b.id}|${jsonOf(b).server || ''}` };   // what collects from the inbox, and what opens its post
const FORM_OWNERS = { again: 'form=', paths: [['json', 'key', 'priv']], bind: (b) => `form|${b.id}|${jsonOf(b).server || ''}` };   // what opens the answers people send
import { finishedSteps } from './forget.mjs';   // `trace`: when an entry of this kind is only a trace and may be let go from memory (forget.mjs)
export const APP_KINDS = [
  // `scope` (read by the engine's scoped sharing, expandScope and normScope): which entries a link for chosen databases covers. `database` says an entry IS a database; `within(body, dbs)` lists the address prefixes this entry puts in the link when its database is among `dbs`.
  // out of one's own view (engine hide): a word about a thing, never a change to it. `item`: a thing a person adds and deletes
  { op: 'hide+', kind: 'hide', cell: 'DEF·Figure', addr: (b, n) => `hide:${b.of}:${n()}` },
  { op: 'ws+', item: true, kind: 'ws', cell: 'INS·Figure', addr: (b) => `ws:${b.id}`, scope: { database: (b) => (b && b.id ? { id: b.id, name: b.name || b.id } : null), within: (b, dbs) => (b && b.id && dbs.includes(b.id) ? [`ws:${b.id}`] : []) } },
  { op: 'tb+', item: true, kind: 'tb', cell: 'INS·Figure', addr: (b) => `tb:${b.id}`, scope: { within: (b, dbs) => (b && b.id && dbs.includes(b.ws) ? [`tb:${b.id}`, ...['fld', 'row', 'rows', 'cell', 'form', 'map', 'view'].map((k) => `${k}:${b.id}:`)] : []) } },
  { op: 'fld+', item: true, kind: 'fld', cell: 'INS·Figure', addr: (b) => `fld:${b.tb}:${b.id}` },
  { op: 'fld=', kind: 'fld-set', cell: 'DEF·Figure', addr: (b) => `fld:${b.tb}:${b.id}` },
  { op: 'row+', item: true, kind: 'row', cell: 'INS·Figure', addr: (b) => `row:${b.tb}:${b.id}` },
  { op: 'rows+', item: true, kind: 'rows', cell: 'INS·Figure', addr: (b, n) => `rows:${b.tb}:${n()}` },
  { op: 'cell=', kind: 'cell-set', cell: 'DEF·Figure', addr: (b) => `cell:${b.tb}:${b.rid}:${b.fid}` },
  { op: 'file+', item: true, kind: 'file', cell: 'INS·Figure', addr: (b, n) => `file:${b.hash || b.name}:${n()}`, bulk: { named: (b) => b.hash, keyed: (b) => (b.big && typeof b.big.k === 'string' ? b.big.k : null), apart: (b) => !!b.big, scan: true, own: (b) => b.hash }, scope: { within: (b, dbs) => (b && b.hash && dbs.includes(b.ws) ? [`file:${b.hash}:`] : []) } },
  { op: 'doc+', item: true, kind: 'doc', cell: 'INS·Figure', addr: (b) => `doc:${b.id}` },
  { op: 'doc=', kind: 'doc-set', cell: 'DEF·Figure', addr: (b) => `doc:${b.id}` },
  { op: 'cmt+', kind: 'cmt', cell: 'INS·Figure', addr: (b) => `cmt:${b.doc}:${b.id}` },
  { op: 'cmt=', kind: 'cmt-set', cell: 'DEF·Figure', addr: (b) => `cmt:${b.doc}:${b.id}` },
  { op: 'share+', kind: 'share', cell: 'INS·Figure', addr: (b, n) => `share:${b.doc}:${n()}` },
  // a voice note's transcript, with the time of each word; reading it again replaces it
  { op: 'blk+', kind: 'blk', cell: 'INS·Figure', addr: (b) => `blk:${b.doc}:${b.id}` },
  { op: 'blk=', kind: 'blk-set', cell: 'DEF·Figure', addr: (b) => `blk:${b.doc}:${b.id}` },
  { op: 'voice+', kind: 'voice', cell: 'INS·Figure', addr: (b, n) => `voice:${b.doc}:${n()}`, bulk: { named: (b) => b.hash, scan: true } },
  { op: 'voice-t=', kind: 'voice-transcript', cell: 'DEF·Figure', addr: (b) => `voice-t:${b.hash}` },
  { op: 'read', kind: 'read', cell: 'EVA·Figure', addr: (b, n) => `read:${b.hash}:${n()}`, bulk: { scan: true, placedWith: (b) => (b.textHash ? { hash: b.textHash, from: b.hash } : null) } },
  { op: 'map', kind: 'map', cell: 'CON·Figure', addr: (b) => `map:${b.src}:${b.col}` },
  // a table's public form: its definition, look and inbox key
  { op: 'form+', item: true, kind: 'form', cell: 'INS·Figure', addr: (b) => `form:${b.tb}:${b.id}`, owners: FORM_OWNERS },
  { op: 'form=', kind: 'form-set', cell: 'DEF·Figure', addr: (b) => `form:${b.tb}:${b.id}`, owners: FORM_OWNERS },
  // a saved view of a table: which view, what it filters, sorts and groups by (app/tableviews.js). Presentation only
  { op: 'view+', item: true, kind: 'view', cell: 'INS·Figure', addr: (b) => `view:${b.tb}:${b.id}` },
  { op: 'view=', kind: 'view-set', cell: 'DEF·Figure', addr: (b) => `view:${b.tb}:${b.id}` },
  // a private inbox of this space: where it is, its keys and its addresses
  { op: 'inbox+', kind: 'inbox', cell: 'INS·Figure', addr: (b) => `inbox:${b.id}`, owners: INBOX_OWNERS },
  { op: 'inbox=', kind: 'inbox-set', cell: 'DEF·Figure', addr: (b) => `inbox:${b.id}`, owners: INBOX_OWNERS },
  // somewhere copies are sent: name and address, never a secret
  { op: 'auto+', item: true, kind: 'auto', cell: 'INS·Figure', addr: (b, n) => `auto:${n()}` },
  { op: 'place+', item: true, kind: 'place', cell: 'INS·Figure', addr: (b) => `place:${b.id}` },
  { op: 'auto-run+', kind: 'auto-run', cell: 'INS·Figure', addr: (b) => `auto-run:${b.id}` },
  { op: 'auto-node+', kind: 'auto-node', cell: 'INS·Figure', addr: (b, n) => `auto-node:${n()}`, trace: { finished: finishedSteps } },
  { op: 'auto-trigger+', kind: 'auto-trigger', cell: 'INS·Figure', addr: (b) => `auto-trigger:${b.id}` },
  { op: 'auto-event+', kind: 'auto-event', cell: 'INS·Figure', addr: (b, n) => `auto-event:${n()}` },
  { op: 'auto-claim+', kind: 'auto-claim', cell: 'INS·Figure', addr: (b) => b.event ? `auto-claim:${b.trigger}:${b.event}` : `auto-claim:${b.trigger}` },
  // a model run on another device of the space (app/infer.mjs): a request, a device saying which models it serves, its claim on a request, the answer
  { op: 'infer+', kind: 'infer', cell: 'INS·Figure', addr: (b) => `infer:${b.id}` },
  { op: 'infer-node=', kind: 'infer-node', cell: 'DEF·Figure', addr: (b) => `infer-node:${b.device}` },
  { op: 'infer-claim+', kind: 'infer-claim', cell: 'INS·Figure', addr: (b) => `infer-claim:${b.req}` },
  { op: 'infer-done+', kind: 'infer-done', cell: 'INS·Figure', addr: (b) => `infer-done:${b.req}` },
  // sharing a login with another device (app/keys/con-figure/login-grant.mjs): the owner's offer, a call sealed to the owner's device, the answer sealed to the asker
  { op: 'login-grant+', kind: 'login-grant', cell: 'CON·Figure', addr: (b) => `login-grant:${b.id}` },
  { op: 'login-call+', kind: 'login-call', cell: 'INS·Figure', addr: (b) => `login-call:${b.id}` },
  { op: 'login-done+', kind: 'login-done', cell: 'INS·Figure', addr: (b) => `login-done:${b.req}` },
  // driving a paired device of the same person, in the background (app/remote-drive.mjs): a question to one node, its answer. Nothing is dialled: both travel the log the way inference does, and no op touches the host's screen
  { op: 'remote-ask+', kind: 'remote-ask', cell: 'INS·Figure', addr: (b) => `remote-ask:${b.id}` },
  { op: 'remote-tell+', kind: 'remote-tell', cell: 'INS·Figure', addr: (b) => `remote-tell:${b.req}` },
  // branching histories (app/branches.mjs): a branch begins at the moment it is written, and a merge brings one line's entries into another
  { op: 'branch+', kind: 'branch', cell: 'INS·Figure', addr: (b) => `branch:${b.id}` },
  { op: 'branch-merge+', kind: 'branch-merge', cell: 'INS·Figure', addr: (b) => `branch-merge:${b.id}` },
  { op: 'project+', kind: 'project', cell: 'INS·Figure', addr: (b) => `project:${b.id}` },
  // Ask: a conversation, its messages (kept in order), and a rename or move
  { op: 'chat+', item: true, kind: 'chat', cell: 'INS·Figure', addr: (b) => `chat:${b.id}` },
  { op: 'chatmsg+', kind: 'chatmsg', cell: 'INS·Figure', addr: (b) => `chatmsg:${b.chat}:${b.id}` },
  { op: 'chat=', kind: 'chat-set', cell: 'DEF·Figure', addr: (b) => `chat:${b.id}:set` },
  { op: 'vfile+', kind: 'vfile', cell: 'INS·Figure', addr: (b) => `vfile:${b.project}:${b.sequence}` },
  // a virtual file made again, and whether it came out as it was (made.mjs)
  { op: 'vfile-check+', kind: 'vfile-check', cell: 'EVA·Pattern', addr: (b) => `vfile-check:${b.file}:${b.by}` },
  // a video a device serves: its title, length and poster; the file stays on that device
  { op: 'media+', item: true, kind: 'media', cell: 'INS·Figure', addr: (b) => `media:${b.id}` },
  // a database or table renamed
  { op: 'ws=', kind: 'ws-set', cell: 'DEF·Figure', addr: (b) => `ws:${b.id}` },
  { op: 'tb=', kind: 'tb-set', cell: 'DEF·Figure', addr: (b) => `tb:${b.id}` },
  // a block moved; spreadsheet cells and tabs
  { op: 'blkm=', kind: 'blk-move', cell: 'DEF·Figure', addr: (b) => `blk:${b.doc}:${b.id}:at` },
  { op: 'shc=', kind: 'sheet-cells', cell: 'DEF·Figure', addr: (b, n) => `sheet:${b.doc}:${n()}` },
  { op: 'shs=', kind: 'sheet-tabs', cell: 'DEF·Figure', addr: (b) => `sheet:${b.doc}:tabs` },
  // the person's public website (publish-site.mjs): its name and domain, and, page by page, the copy they approved to go public (or that it is private)
  { op: 'site=', kind: 'site-set', cell: 'DEF·Figure', addr: () => 'site:space' },
  { op: 'site-page=', kind: 'site-page', cell: 'DEF·Figure', addr: (b) => `site-page:${b.doc}` },
  // a link to one document (doc-link.mjs): where it is kept and the secrets that write it or turn it off, or that it is off
  { op: 'link=', kind: 'link-set', cell: 'DEF·Figure', addr: (b) => `link:${b.doc}` },
  // portals (portal.mjs): which tables outside people see, one seat per person (their invite and the link to their own space), and which row is whose
  { op: 'portal=', kind: 'portal-set', cell: 'DEF·Figure', addr: (b) => `portal:${b.id}` },
  { op: 'seat=', kind: 'seat-set', cell: 'DEF·Figure', addr: (b) => `seat:${b.id}` },
  // what an outside person has written, exactly as they sealed it: this log holds it and cannot open it without their grant
  { op: 'pdata=', kind: 'person-data', cell: 'DEF·Figure', addr: (b) => `pdata:${b.id}` },
  // the key that counts all of one person's room at a relay together (pool.mjs), sealed to the owner's devices
  { op: 'pool=', kind: 'pool-key', cell: 'DEF·Figure', addr: (b) => `pool-key:${b.pub}` },
  // apps a person makes (maker.mjs): the app with its keys sealed to the owner's devices, and what the maker wrote to one visitor, sealed the same way
  { op: 'madeapp=', kind: 'made-app', cell: 'DEF·Figure', addr: (b) => `made-app:${b.id}` },
  { op: 'madesay=', kind: 'made-say', cell: 'DEF·Figure', addr: (b) => `made-say:${b.id}` },
  { op: 'tie=', kind: 'tie-set', cell: 'DEF·Figure', addr: (b) => `tie:${b.tb}:${b.rid}` },
  // the video relay of this space
  { op: 'ice=', kind: 'ice-set', cell: 'DEF·Figure', addr: (b) => 'ice:relay' },
  // mail, calendar and contacts: the helper device (app/pim.mjs) holds the service password and writes what it reads from the person's own provider as
  // entries; a request to send or add is an entry too, and the helper writes back when it is done. A person's private key never appears here
  // unsealed: it is kept under their own passphrase.
  { op: 'mail+', kind: 'mail', cell: 'INS·Figure', addr: (b) => `mail:${b.id}`, bulk: { named: (b) => (b.part ? b.part.h : null), keyed: (b) => (b.part ? b.part.h : null) } },
  { op: 'mail-out+', kind: 'mail-out', cell: 'INS·Figure', addr: (b) => `mail-out:${b.id}`, bulk: { named: (b) => (b.part ? b.part.h : null), keyed: (b) => (b.part ? b.part.h : null) } },
  { op: 'cal+', item: true, kind: 'cal', cell: 'INS·Figure', addr: (b, n) => `cal:${b.id}:${n()}` },
  { op: 'cal-out+', kind: 'cal-out', cell: 'INS·Figure', addr: (b) => `cal-out:${b.id}` },
  { op: 'ct+', item: true, kind: 'contact', cell: 'INS·Figure', addr: (b, n) => `ct:${b.id}:${n()}` },
  { op: 'ct-out+', item: true, kind: 'contact-out', cell: 'INS·Figure', addr: (b) => `ct-out:${b.id}` },
  { op: 'pim-claim+', kind: 'pim-claim', cell: 'INS·Figure', addr: (b) => `pim-claim:${b.of}` },
  { op: 'pim-done+', kind: 'pim-done', cell: 'INS·Figure', addr: (b) => `pim-done:${b.of}` },
  { op: 'pgp+', kind: 'pgp-key', cell: 'INS·Figure', addr: (b) => `pgp:${b.fp}` },
  { op: 'pgp-me=', kind: 'pgp-mine', cell: 'DEF·Figure', addr: (b) => 'pgp:mine' },
  { op: 'mail-st+', kind: 'mail-state', cell: 'INS·Figure', addr: (b, n) => `mail-st:${b.of}:${n()}` },
  // messages: in a conversation's own space (msg+); over radio (LoRa), in the person's own space: what came in, what to send, and what a radio did with it
  { op: 'msg+', item: true, kind: 'msg', cell: 'INS·Figure', addr: (b) => `msg:${b.id}` },
  { op: 'radio+', kind: 'radio', cell: 'INS·Figure', addr: (b) => `radio:${b.id}` },
  { op: 'radio-out+', kind: 'radio-out', cell: 'INS·Figure', addr: (b) => `radio-out:${b.id}` },
  { op: 'radio-done+', kind: 'radio-done', cell: 'INS·Figure', addr: (b) => `radio-done:${b.of}` },
  // the same three for a MeshCore radio (mesh-chat.mjs): a channel or a person on its mesh
  { op: 'mesh+', kind: 'mesh', cell: 'INS·Figure', addr: (b) => `mesh:${b.id}` },
  { op: 'mesh-out+', kind: 'mesh-out', cell: 'INS·Figure', addr: (b) => `mesh-out:${b.id}` },
  { op: 'mesh-done+', kind: 'mesh-done', cell: 'INS·Figure', addr: (b) => `mesh-done:${b.of}` },
  // a handshake (mesh-shake.mjs): what this side, or the other, packs messages with. Nothing in it is secret
  { op: 'mesh-shake+', kind: 'mesh-shake', cell: 'INS·Figure', addr: (b) => `mesh-shake:${b.id}` },
  // the keys Foldbase locks those messages with (mesh-seal.mjs): this person's own pair (`s` is for the owner's devices only), each public half another person gave, and whose radio one is (`pair`), with the secret those two share (`q`)
  { op: 'mesh-key+', kind: 'mesh-key', cell: 'INS·Figure', addr: (b) => `mesh-key:${b.id}`, owners: { paths: [['s'], ['q']], bind: (b) => `mesh-key|${b.id}` } },
  // talks between two people (pairs.mjs), in the person's own space: who, an invite still out, what came, what was said, and what became of it. The secrets are for the owner's devices only
  { op: 'dm-pair+', kind: 'dm-pair', cell: 'INS·Figure', addr: (b) => `dm-pair:${b.id}`, owners: { paths: [['s'], ['k'], ['who']], bind: (b) => `dm-pair|${b.id}` } },
  { op: 'dm-pair=', kind: 'dm-pair-set', cell: 'DEF·Figure', addr: (b) => `dm-pair:${b.id}:set`, owners: { paths: [['who']], bind: (b) => `dm-pair-set|${b.id}` } },
  { op: 'dm-invite+', kind: 'dm-invite', cell: 'INS·Figure', addr: (b) => `dm-invite:${b.id}`, owners: { paths: [['s'], ['who']], bind: (b) => `dm-invite|${b.id}` } },
  { op: 'dm-invite=', kind: 'dm-invite-set', cell: 'DEF·Figure', addr: (b) => `dm-invite:${b.id}:set` },
  // find me (find.mjs): whether this person is on the public list, as what, and the keys made for it
  { op: 'dm-find=', kind: 'dm-find-set', cell: 'DEF·Figure', addr: (b) => `dm-find:${b.id}:set`, owners: { paths: [['k']], bind: (b) => `dm-find-set|${b.id}` } },
  { op: 'dm-in+', kind: 'dm-in', cell: 'INS·Figure', addr: (b) => `dm-in:${b.pair}:${b.id}` },
  { op: 'dm-out+', kind: 'dm-out', cell: 'INS·Figure', addr: (b) => `dm-out:${b.pair}:${b.id}` },
  { op: 'dm-done+', kind: 'dm-done', cell: 'INS·Figure', addr: (b) => `dm-done:${b.pair}:${b.of}:${b.st}` },
  { op: 'rule+', kind: 'mail-rule', cell: 'INS·Figure', addr: (b) => `rule:${b.id}` },
  // a calendar: one kept here, or one followed by its web address
  { op: 'calsrc+', item: true, kind: 'calendar-source', cell: 'INS·Figure', addr: (b) => `calsrc:${b.id}` },
  // a feed followed (feeds-ui.js), and its folder or that it was unfollowed. What it says is read again on each device, never kept in the log
  // `own`: a feed whose address is a secret (a paid podcast), followed in a space other people are in: { url, title } as JSON, for the owner's devices only
  { op: 'feed+', item: true, kind: 'feed', cell: 'INS·Figure', addr: (b) => `feed:${b.id}`, owners: { paths: [['own']], bind: (b) => `feed|${b.id}` } },
  { op: 'feed=', kind: 'feed-set', cell: 'DEF·Figure', addr: (b) => `feed:${b.id}:set` },
  // where a device is in a podcast episode, or its list of what is next (podcast.mjs `said`): for the owner's devices only. `slot` is made up on the device, one for each thing said, so the newest word is all that is kept
  { op: 'play=', kind: 'podcast-place', cell: 'DEF·Figure', addr: (b) => `play:${b.slot}`, owners: { paths: [['s']], bind: (b) => `play|${b.slot}` }, trace: { newest: (b) => b.n } },
  // a folder in a Drive section; its new name; where an item sits; a link a helper is asked to fetch
  // a big folder (big-folder.mjs): one entry however many files it holds; the list of them is with the data. `bigfolder=`: its name, how much is in it (said now and then), its places, the devices that write in it
  { op: 'bigfolder+', item: true, kind: 'bigfolder', cell: 'INS·Figure', addr: (b) => `bigfolder:${b.id}`, bulk: { keyed: (b) => (typeof b.k === 'string' ? b.k : null), apart: () => true }, scope: { within: (b, dbs) => (b && b.id && dbs.includes(b.ws) ? [`bigfolder:${b.id}`] : []) } },
  { op: 'bigfolder=', kind: 'bigfolder-set', cell: 'DEF·Figure', addr: (b) => `bigfolder:${b.id}` },
  { op: 'folder+', item: true, kind: 'folder', cell: 'INS·Figure', addr: (b) => `folder:${b.id}` },
  { op: 'folder=', kind: 'folder-set', cell: 'DEF·Figure', addr: (b) => `folder:${b.id}:name` },
  { op: 'in=', kind: 'placed-in', cell: 'DEF·Figure', addr: (b) => `in:${b.ref}` },
  { op: 'pos=', kind: 'placed-at', cell: 'DEF·Figure', addr: (b) => `pos:${b.ref}` },
  { op: 'ficon=', kind: 'folder-icon', cell: 'DEF·Figure', addr: (b) => `ficon:${b.ref}` },
  { op: 'url-in+', kind: 'url-in', cell: 'INS·Figure', addr: (b) => `url-in:${b.id}` },
  // pim-ok=: the founder approving (or taking back) a helper, with the key it was approved under (pim-trust.mjs); an account's sign-in sealed to the helper's key; what the helper reports about it; a helper announcing itself   // read / archived, newest wins; a rule about mail from one sender
  { op: 'pim-cred+', kind: 'pim-cred', cell: 'INS·Figure', addr: (b, n) => `pim-cred:${b.id}:${n()}` },
  { op: 'pim-key+', kind: 'pim-key', cell: 'INS·Figure', addr: (b, n) => `pim-key:${b.kid}:${b.to}:${n()}` },
  { op: 'pim-acct=', kind: 'pim-acct', cell: 'DEF·Figure', addr: (b) => `pim-acct:${b.id}` },
  { op: 'pim-helper=', kind: 'pim-helper', cell: 'DEF·Figure', addr: (b) => `pim-helper:${b.dev}` },
  { op: 'pim-ok=', kind: 'pim-approve', cell: 'DEF·Figure', addr: (b) => `pim-ok:${b.dev}` },
  // a design (design.mjs): itself, its elements, one entry for each property of each, and the letters of its texts, so that people changing one together change different entries
  { op: 'dsg+', item: true, kind: 'dsg', cell: 'INS·Figure', addr: (b) => `dsg:${b.id}`, scope: { within: (b, dbs) => (b && b.id && dbs.includes(b.ws) ? [`dsg:${b.id}`, `elm:${b.id}:`] : []) } },
  { op: 'dsg=', kind: 'dsg-set', cell: 'DEF·Figure', addr: (b) => `dsg:${b.id}:${b.k}` },
  { op: 'elm+', kind: 'elm', cell: 'INS·Figure', addr: (b) => `elm:${b.d}:${b.id}` },
  { op: 'elm=', kind: 'elm-set', cell: 'DEF·Figure', addr: (b) => `elm:${b.d}:${b.id}:${b.k}` },
  { op: 'elt+', kind: 'elm-text', cell: 'INS·Figure', addr: (b) => `elm:${b.d}:${b.id}:text:${b.o}` },
  // what a device has open and has in hand (presence.js): one line for each device, each entry an update of its own one before it (`of`), so that who worked on what, and when, can be read back
  { op: 'at=', kind: 'at', cell: 'SIG·Figure', addr: (b) => `at:${b.by}` },
  // an app of somebody else's that is run here (apprun.mjs), one line for each device, app and thing, each entry an update of the one before it: what passed in and out of it (`flow`), the addresses it may reach (`allow`), what it saves (`keep`)
  { op: 'app=', kind: 'app-run', cell: 'SIG·Figure', addr: (b) => `app:${b.by}:${b.app}:${b.k}` },
  // the browser (browser-core.mjs): a bookmark, a reading-list item or a page sent to a device; and a setting, what a site may do, or a device's open tabs
  { op: 'browse+', item: true, kind: 'browse', cell: 'INS·Figure', addr: (b) => `browse:${b.k}:${b.id}` },
  { op: 'browse=', kind: 'browse-set', cell: 'DEF·Figure', addr: (b) => `browse:${b.key}` },
  // who says a name is, or is not, the referent the reader bound it to (mentions.js): ONE kind in ONE cell (pharos refuses a kind in two), with a polarity, as janus writes same_referent. A writer saying it again at the same address is that writer changing what it said; the author is the entry's own writer, never a field of the body.
  // what a device says it has to lend (resources.mjs): written only once the person shares that device
  { op: 'node-res=', kind: 'node-res', cell: 'DEF·Figure', addr: (b) => `node-res:${b.device}` },
  // document forks (forks.mjs): with the copy itself (doc+, INS) these are the nine operators, each a move a person makes
  { op: 'fork+', kind: 'fork', cell: 'CON·Figure', addr: (b) => `fork:${b.doc}` },
  { op: 'fork-part+', kind: 'fork-part', cell: 'SEG·Figure', addr: (b) => `fork:${b.doc}:part` },
  { op: 'fork-name=', kind: 'fork-name', cell: 'DEF·Figure', addr: (b) => `fork:${b.doc}:name` },
  { op: 'fork-flag=', kind: 'fork-flag', cell: 'SIG·Figure', addr: (b) => `fork:${b.doc}:ready` },
  { op: 'fork-hold+', kind: 'fork-hold', cell: 'NUL·Figure', addr: (b, n) => `fork:${b.doc}:hold:${n()}` },
  { op: 'fork-judge+', kind: 'fork-judge', cell: 'EVA·Figure', addr: (b, n) => `fork:${b.doc}:judge:${n()}` },
  { op: 'fork-merge+', kind: 'fork-merge', cell: 'SYN·Figure', addr: (b, n) => `fork:${b.doc}:merge:${n()}` },
  { op: 'fork-rebase+', kind: 'fork-rebase', cell: 'REC·Figure', addr: (b, n) => `fork:${b.doc}:rebase:${n()}` },
  // which version of the one-file app a device began writing with (portable/open.mjs): a claim by its writer, shown and never acted on
  { op: 'app+', kind: 'app-version', cell: 'INS·Figure', addr: (b, n) => `app:${n()}` },
  { op: 'same=', kind: 'same_referent', cell: 'CON·Figure', addr: (b) => `same:${b.key}` },
];
