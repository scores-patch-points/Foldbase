// prune-ui.mjs: the founder's words and screens for cutting a person off (the Pruner: hyphae/prune.mjs, engine `prune`, `sponsorLink`; the part that reads a space is account-pockets.mjs `prunePreview`).
// Plain builders like network-ui.mjs, so a test can read them: nothing here touches a page or a space. The page supplies `esc` and `ic` and the handlers behind the buttons (`pruneAsk`, `pruneGo`, `memberLink`).
//
// WHAT THE SCREEN SAYS, AND WHAT IT DOES NOT. Cutting someone off takes them out together with their other devices (the ones they linked as one person's) and everyone who joined through a link made for
// them. It shows who would go BEFORE anything is done, says that it cannot be undone, and names the devices that stay although nothing says who let them in (they may have come in through this person).
// It does not say a person is gone for good, or that what they already hold is gone: a removed device keeps what it read. It promises nothing about anonymity, safety or security.
// The words follow network-ui.mjs: say what a person can do, no technical words (JARGON), and "locked" is the word for protected (not needed here). The lint is in test/prune-ui.test.mjs, over allWords().
export const COPY = {
  title: 'Cutting someone off',
  intro: 'Cutting a person off takes them out of this network, together with their other devices and everyone who joined through a link you made for them. You see who would go first.',
  introLinks: 'Foldbase can tell who let someone in only when you made the link for a member. Make a link for a member before they invite anyone. A link you share yourself counts as yours.',
  linksOff: 'The rules say only you add people, so a member cannot be given a link of their own.',
  cut: 'Cut off this person',
  makeLink: 'Make a link for this member',
  previewTitle: (who) => `Cut off ${who}?`,
  goHeading: 'These devices would be cut off',
  why: {
    chosen: 'The person you chose',
    'same-person': 'Another device of the same person',
    'let-in': 'Came in through a link made for someone who is cut off',
    'not-ready': 'Has not opened the updated app yet, so it cannot be kept when others are taken out',
  },
  stayHeading: 'These devices stay, because nothing says who let them in',
  stayNote: 'If one of them came in through this person, it is still here. You can cut it off on its own.',
  limits: [
    'This cannot be undone.',
    'They get nothing new, and nothing they send is accepted. They keep what they already have, and what they wrote before stays here.',
    'Every link you made before stops working. Make a new one for anyone who still needs to join.',
  ],
  findsOnly: 'Foldbase finds a person’s other devices only when they were linked together as theirs. Another device of theirs can still be here.',
  nothing: 'There is nothing to cut off: this person is not in this network now.',
  confirm: 'Cut them off', keep: 'Keep them in', back: 'Back to the network',
  done: (n) => (n === 1 ? 'Cut off 1 device.' : `Cut off ${n} devices.`),
  doneStay: 'Still here, with nothing saying who let them in',
  changed: 'Who would go changed while you were looking, so nothing was cut off. Here is the list again.',
  device: (name, code) => `${name || 'A device'} (${code})`,
  link: {
    title: (who) => `A link for ${who}`,
    line: (who) => `Anyone who joins with this link counts as ${who}’s, so if you cut ${who} off, they go too.`,
    care: 'Anyone who has this link can join. Send it only to people you mean to let in.',
    once: 'It is shown here once and is not kept on this screen. Making it again gives the same link.',
    done: 'Done',
  },
  errors: {
    NOT_FOUNDER: 'Only the device that made this network can do this.',
    MEMBER_LINKS_OFF: 'The rules say only you add people, so a member cannot be given a link of their own.',
    NO_SUCH_MEMBER: 'That device is not in this network now.',
    other: 'That could not be done',
  },
};

const plainHelpers = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: () => '' };
const H = (h) => ({ ...plainHelpers, ...(h || {}) });
/** the short code of a device (what the network window shows as its id) */
export const codeOf = (pub) => String(pub).slice(0, 8);

/** what a person reads when a call failed: the words for a reason we know, and the plain reason as it was said for one we do not */
export function errorText(e) {
  const known = COPY.errors[e && e.code];
  return known || `${COPY.errors.other}${e && e.message ? `: ${e.message}` : ''}`;
}

/** the buttons at the end of one member's row in the network window (the founder's window only: the page passes this to `detailsHtml`, which calls it for a founder alone) */
export function rowHtml(member, { canLink = false } = {}, h) {
  const { esc } = H(h), pub = esc(member.pub);
  return `<button class="b" type="button" onclick="pruneAsk('${pub}')">${esc(COPY.cut)}</button>${canLink ? `<button class="b g" type="button" onclick="memberLink('${pub}')">${esc(COPY.makeLink)}</button>` : ''}`;
}

/** the short card above the rules in the network window: what cutting off does, how a link for a member is what lets Foldbase tell who let whom in, and why a member may not have one. Only when there is someone to cut off. */
export function cardHtml({ others = 0, canLink = false } = {}, h) {
  const { esc } = H(h); if (!others) return '';
  return `<div class="gt">${esc(COPY.title.toUpperCase())}</div><div class="note" style="margin-bottom:6px">${esc(COPY.intro)}</div><div class="note" style="margin-bottom:6px">${esc(canLink ? COPY.introLinks : COPY.linksOff)}</div>`;
}

const listHtml = (pubs, nameOf, esc, why = null) => pubs.map((p) => `<div class="mrow"><span><b>${esc(COPY.device(nameOf(p), codeOf(p)))}</b>${why && why[p] ? `<div class="note">${esc(COPY.why[why[p]] || '')}</div>` : ''}</span></div>`).join('');

/**
 * the sheet that says who would go, before anything is done. `preview` is `prunePreview` (go, why, stay, node); `nameOf(pub)` says what to call a device ('' for none). With `changed`, it says the list changed
 * since the person last looked. Nothing to cut off: it says so and offers no button to cut.
 */
export function previewHtml(preview, { nameOf = () => '', changed = false } = {}, h) {
  const { esc, ic } = H(h), who = nameOf(preview.node) || 'this person', close = `<button class="b g" style="margin-left:auto" type="button" aria-label="${esc(COPY.back)}" onclick="openNetwork()">${ic('x')}</button>`;
  const head = `<div class="fh" style="margin-bottom:6px"><h2>${esc(COPY.previewTitle(who))}</h2>${close}</div>${changed ? `<div class="note wwarn" style="margin:6px 0">${esc(COPY.changed)}</div>` : ''}`;
  const stay = preview.stay && preview.stay.length ? `<div class="gt">${esc(COPY.stayHeading)}</div>${listHtml(preview.stay, nameOf, esc)}<div class="note">${esc(COPY.stayNote)}</div>` : '';
  if (!preview.go.length) return `${head}<div class="note">${esc(COPY.nothing)}</div>${stay}<button class="b" type="button" onclick="openNetwork()">${esc(COPY.back)}</button>`;
  return `${head}<div class="gt">${esc(COPY.goHeading)}</div>${listHtml(preview.go, nameOf, esc, preview.why)}${stay}`
    + `<div class="note wwarn" style="margin:10px 0 6px"><b>${esc(COPY.limits[0])}</b> ${COPY.limits.slice(1).map((x) => esc(x)).join(' ')}</div><div class="note" style="margin-bottom:8px">${esc(COPY.findsOnly)}</div>`
    + `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="b p" type="button" onclick="pruneGo('${esc(preview.node)}')">${esc(COPY.confirm)}</button><button class="b" type="button" onclick="openNetwork()">${esc(COPY.keep)}</button></div>`;
}

/** what was done: the devices that are gone (`went`, named from before they went; by default the ones `prune` named), and the ones still here that nothing says who let in. `result` is what `prunePersonChecked` gave. */
export function doneHtml(result, { nameOf = () => '', went = null } = {}, h) {
  const { esc } = H(h), gone = went || result.pruned || [], stay = (result.unattributed || []).filter((p) => !gone.includes(p));
  return `<div class="fh" style="margin-bottom:6px"><h2>${esc(COPY.done(gone.length))}</h2></div>`
    + `${listHtml(gone, nameOf, esc)}`
    + (stay.length ? `<div class="gt">${esc(COPY.doneStay)}</div>${listHtml(stay, nameOf, esc)}<div class="note">${esc(COPY.stayNote)}</div>` : '')
    + `<div class="note" style="margin:8px 0">${esc(COPY.limits[2])}</div><button class="b p" type="button" onclick="openNetwork()">${esc(COPY.back)}</button>`;
}

/** the sheet that shows a link made for a member, once: in a box to copy from, with who it is for and what that means */
export function linkSheetHtml(who, link, h) {
  const { esc, ic } = H(h), L = COPY.link;
  return `<div class="fh" style="margin-bottom:6px"><h2>${esc(L.title(who))}</h2><button class="b g" style="margin-left:auto" type="button" aria-label="${esc(L.done)}" onclick="closeM()">${ic('x')}</button></div>`
    + `<div class="note" style="margin-bottom:6px">${esc(L.line(who))}</div><div class="note wwarn" style="margin-bottom:6px">${esc(L.care)}</div>`
    + `<textarea readonly rows="4" style="width:100%" onclick="this.select()" aria-label="${esc(L.title(who))}">${esc(link)}</textarea><div class="note" style="margin:6px 0 8px">${esc(L.once)}</div>`
    + `<button class="b p" type="button" onclick="closeM()">${esc(L.done)}</button>`;
}

/** every sentence a person can read here, for the lint (the ones that take a name or a number, with some) */
export function allWords() {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(COPY);
  out.push(COPY.previewTitle('Maria\u2019s phone'), COPY.previewTitle('this person'), COPY.done(1), COPY.done(3), COPY.device('', '1a2b3c4d'), COPY.device('Maria\u2019s phone', '1a2b3c4d'), COPY.link.title('Maria'), COPY.link.line('Maria'), errorText({ code: 'NOPE' }), errorText({ code: 'NOPE', message: 'it broke' }));
  return out;
}
