// rules-ui.mjs: the words and the screens for a space's rules list, and for the person's defaults for spaces they will make. Plain HTML builders (no page, no engine), so each can be tested, in the style of network-ui.mjs;
// the page supplies `esc` and `ic` and the actions behind the buttons: setRule(rule, value), letInDevice(pub), removeDevice(pub), setDefaultRule(rule, value).
//
// THE RULE FOR THE WORDS (network-ui.mjs): say what a person can DO, in plain words, and every sentence is in COPY so a test can check all of it: none of the technical words in JARGON, and none of PROMISES (nothing here says a
// space is safe, secure or anonymous, because the rules do not make it so). "Locked" is the word for protected.
// WHAT EACH SENTENCE MAY CLAIM. Every claim is about what a link gives and what a device that opens it can do, and app/test/rules.test.mjs test 8 asks the engine whether it is so, for every pair of values. What is NOT held is said
// on the screen in `limit`: a person who gets a link can look at what is in the space until they are taken out. A rule nobody has chosen says so (`unset`) and says what really happens.
import { RULES, RULE_NAMES } from './hyphae/rules.mjs';

/** words that promise what the rules do not give. The test fails if any appears in COPY or in a screen. */
export const PROMISES = ['safe', 'safer', 'safely', 'safety', 'secure', 'secures', 'secured', 'security', 'anonymous', 'anonymity', 'untraceable', 'guarantee', 'guarantees', 'guaranteed', 'protect', 'protects', 'protected', 'hidden', 'hide', 'hides', 'invisible', 'impossible', 'never'];

export const COPY = {
  title: 'Rules for this space',
  introYou: 'You made this space, so you decide who can add people and what a new device can do. Only you can change these rules.',
  introMember: 'The person who made this space decides who can add people and what a new device can do. These are their rules, and only they can change them.',
  who: 'Who can change this', whoAnswer: 'Only the person who made this space',
  unset: 'Not chosen yet. Until it is, a link lets people change things straight away, as links always did.',
  contested: 'Two changes were made at the same moment. The newer one is used.',
  now: 'Now', choose: 'Choose',
  rules: {
    add: { title: 'Who can add people', ask: 'Who can add people to this space?' },
    newDevice: { title: 'What a new device can do', ask: 'What can a new device do?' },
  },
  values: {
    add: {
      founder: { label: 'Only the person who made this space', you: 'Only you', detail: 'Only you add people, and a member does not get a link of its own. Someone who gets a copy of a link can look at what is in this space, and cannot change anything until you let their device in.', detailMember: 'Only the person who made this space adds people, and a member does not get a link of its own. Someone who gets a copy of a link can look at what is in this space, and cannot change anything until that person lets their device in.' },
      approve: { label: 'Members can pass a link on, and each new device needs a yes', you: 'Members can pass a link on, and I say yes to each new device', detail: 'A member can give a link to someone. That person can look at what is in this space, and cannot change anything until you let their device in.', detailMember: 'A member can give a link to someone. That person can look at what is in this space, and cannot change anything until the person who made it lets their device in.' },
      members: { label: 'Members can add people', you: 'Members can add people', detail: 'A member can pass a link on to someone, and you will see their device in the list of devices.', detailMember: 'A member can pass a link on to someone.' },
    },
    newDevice: {
      read: { label: 'Look only', you: 'Look only', detail: 'A new device can look at what is in this space, and cannot change anything unless you let that device in.', detailMember: 'A new device can look at what is in this space, and cannot change anything unless the person who made it lets that device in.' },
      write: { label: 'Look and change things', you: 'Look and change things', detail: 'A new device can change things as well as look. Whether that is straight away or after a yes depends on who can add people.', detailMember: 'A new device can change things as well as look. Whether that is straight away or after a yes depends on who can add people.' },
    },
  },
  arrival: {
    writes: 'A person who opens a link can change things straight away.',
    waits: 'A person who opens a link can look at once. They can change things only after their device has been let in.',
    reads: 'A person who opens a link can look and cannot change anything.',
  },
  limit: 'Anyone who gets a link can look at what is in this space until they are taken out.',
  waiting: {
    title: 'Waiting for a yes', none: 'Nobody is waiting.', unnamed: 'A new device',
    help: 'These devices can look and cannot change anything yet.', letIn: 'Let this device change things', remove: 'Take it out',
    removeAsk: (name) => `Take ${name || 'this device'} out of this space? It stops getting anything new.`,
  },
  history: { rule: 'Rule changed', defaultRule: 'Rule for new spaces changed', is: 'is now' },
  defaults: {
    title: 'Rules for new spaces',
    intro: 'A new space you make starts with these rules. Changing them here does not change spaces you already made.',
    start: 'New spaces start with', note: 'Each space keeps its own rules once it is made.',
  },
};

const plainHelpers = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: () => '' };
const H = (h) => ({ ...plainHelpers, ...(h || {}) });
const known = (rule, value) => Object.hasOwn(RULES, rule) && RULES[rule].values.includes(value) && COPY.values[rule][value];

/** the sentence for a value, in the voice of whoever is reading: `you` (the person who made the space) or a member */
export const detailOf = (rule, value, founder) => { const c = known(rule, value); return c ? (founder ? c.detail : c.detailMember) : ''; };
export const labelOf = (rule, value, founder) => { const c = known(rule, value); return c ? (founder ? c.you : c.label) : ''; };

const options = (rule, value, esc, founder) => RULES[rule].values.map((v) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(labelOf(rule, v, founder))}</option>`).join('');

/**
 * the rules list of one space: for each rule, what it is now, what that means, and who can change it. `view` is rules-space.mjs `viewOf`: { founder, arrival, rules: [{ rule, value, set, contested }], waiting: [{ pub, id, name }] }.
 * The person who made the space gets a choice for each rule and the list of devices waiting for a yes; everyone else reads the same list and has no choice.
 */
export function rulesHtml(view, h) {
  const { esc } = H(h), v = view || {}, founder = !!v.founder, C = COPY;
  let out = `<div class="gt">${esc(C.title.toUpperCase())}</div><div class="note" style="margin-bottom:8px">${esc(founder ? C.introYou : C.introMember)}</div>`;
  for (const r of v.rules || []) {
    if (!known(r.rule, r.value)) continue;
    const t = C.rules[r.rule];
    out += `<div class="mrow"><span><b>${esc(t.title)}</b>`
      + ` <i class="chip" style="font-style:normal">${esc(C.now)}: ${esc(labelOf(r.rule, r.value, founder))}</i>`
      + `<div class="note">${esc(detailOf(r.rule, r.value, founder))}</div>`
      + (r.set ? '' : `<div class="note">${esc(C.unset)}</div>`)
      + (r.contested ? `<div class="note">${esc(C.contested)}</div>` : '')
      + `<div class="note">${esc(C.who)}: ${esc(C.whoAnswer)}</div></span>`
      + (founder ? `<select aria-label="${esc(t.ask)}" onchange="setRule('${esc(r.rule)}', this.value)">${options(r.rule, r.value, esc, founder)}</select>` : '') + `</div>`;
  }
  if (C.arrival[v.arrival]) out += `<div class="note" style="margin-top:8px">${esc(C.arrival[v.arrival])}</div>`;
  out += `<div class="note">${esc(C.limit)}</div>`;
  if (founder) out += waitingHtml(v.waiting || [], h);
  return out;
}

/** the devices waiting for the founder's yes: each with a button to let it change things and one to take it out. Nothing when nobody is waiting. */
export function waitingHtml(list, h) {
  const { esc } = H(h), W = COPY.waiting;
  let out = `<div class="gt" style="margin-top:12px">${esc(W.title.toUpperCase())}</div>`;
  if (!list.length) return out + `<div class="note">${esc(W.none)}</div>`;
  out += `<div class="note" style="margin-bottom:8px">${esc(W.help)}</div>`;
  return out + list.map((d) => `<div class="mrow"><span><b>${esc(d.name || W.unnamed)}</b><div class="note mono">${esc(d.id || '')}</div></span><span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="b p" type="button" onclick="letInDevice('${esc(d.pub)}')">${esc(W.letIn)}</button><button class="b" type="button" onclick="removeDevice('${esc(d.pub)}')">${esc(W.remove)}</button></span></div>`).join('');
}

/**
 * the person's defaults for spaces they will make: `view` is { defaults: { [rule]: value } } (what a new space starts with: rules-space.mjs `defaultsOf`, with where a new space starts for a rule they have not set).
 * Only the person's own devices have this screen; it makes no claim about any space that exists.
 */
export function defaultsHtml(view, h) {
  const { esc } = H(h), D = COPY.defaults, d = (view && view.defaults) || {};
  let out = `<div class="gt">${esc(D.title.toUpperCase())}</div><div class="note" style="margin-bottom:8px">${esc(D.intro)}</div>`;
  for (const rule of RULE_NAMES) {
    const value = known(rule, d[rule]) ? d[rule] : RULES[rule].start, t = COPY.rules[rule];
    out += `<div class="mrow"><span><b>${esc(t.title)}</b><div class="note">${esc(D.start)}: ${esc(labelOf(rule, value, true))}</div><div class="note">${esc(detailOf(rule, value, true))}</div></span><select aria-label="${esc(t.ask)}" onchange="setDefaultRule('${esc(rule)}', this.value)">${options(rule, value, esc, true)}</select></div>`;
  }
  return out + `<div class="note">${esc(D.note)}</div>`;
}

/** the line the page's change history shows for a rule entry (its body: { rule, value, default? }), in words, or '' for a body that is not a rule. The history is read by everyone in the space, so it names the rule and not who may change it. */
export function historyLine(body) {
  if (!body || !known(body.rule, body.value)) return '';
  return `${body.default === true ? COPY.history.defaultRule : COPY.history.rule}: ${COPY.rules[body.rule].title} ${COPY.history.is} "${labelOf(body.rule, body.value, false)}"`;
}

/** every sentence in this file a person can read, for the lint (functions are called with a sample name) */
export function allWords() {
  const out = [], walk = (x) => { if (typeof x === 'string') out.push(x); else if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') Object.values(x).forEach(walk); else if (typeof x === 'function') out.push(x('Sam')); };
  walk(COPY); return out;
}
