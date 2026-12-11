// splice-ui.mjs: the words and the sheet for joining two networks. Pure strings (HTML): no DOM, no globals, and nothing here reads a network. The page hands in what it already has for
// escaping, h = { esc }, and the joined view from splice-pockets.mjs (`joinedView`) turned into what a person reads by `modelOf`.
// The app says "network". Every sentence is in `COPY`, and `allWords()` lists them for the lint in test/splice-ui.test.mjs (no technical words, and no promise of anonymity, safety or security).
// A clash is shown with each side's words and no winner: the sheet never says which one to keep, and says that a founder settles it by changing their own network.

const plainHelpers = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) };
const H = (h) => ({ ...plainHelpers, ...(h || {}) });

export const COPY = {
  title: 'Join two networks',
  intro: 'Two networks can become one. The person who made each network has to agree, so neither of you can do it alone. Nothing is copied or taken from either network, and each of you stays the one who looks after your own.',
  steps: [
    'Each of you copies the details of your own network and sends them to the other.',
    'One of you pastes the other’s details here and gets an offer to send back.',
    'The other pastes the offer and says yes. That makes the agreement, and it is saved in their network.',
    'The first one pastes the finished agreement. It is saved in their network too.',
  ],
  actions: { copy: 'Copy the details of this network', paste: 'Paste the other network’s details', offer: 'Make an offer', answer: 'Paste an offer and say yes', accept: 'Paste the finished agreement' },
  onlyMaker: 'Only the person who made this network can join it to another.',
  none: 'This network is not joined to any other.',
  state: {
    counts: (name) => `Joined with ${name}.`,
    unseen: (name) => `Joined with ${name}, which this device cannot see yet. You will see its people and its history here once it can.`,
    refused: (name, why) => `An agreement with ${name} was found but does not count: ${why}.`,
  },
  refused: {
    half: 'only one of the two has agreed',
    changed: 'the person who signed is no longer the one who made that network',
    other: 'it is not signed by both of them',
  },
  notesTitle: 'Where the two networks do not agree',
  noNotes: 'The two networks agree about everything they have both set.',
  note: (thing, sides) => `They do not agree about ${thing}. ${sides.map((s) => `${s.name} says ${s.value}.`).join(' ')}`,
  noteHow: 'Nothing has been changed for either of you, and nothing has been picked. The person who made a network can change their own to match the other, and this note goes away. Until then each network keeps its own way for its own people.',
  doorHeld: 'Until you agree about who the network is for, nobody from the other network is let in.',
  things: { audience: 'who the network is for', 'members-may-add': 'whether members may add other people', other: 'something you have both set' },
  values: { me: 'only the devices of the person who made it', others: 'other people too', yes: 'yes', no: 'no' },
  settle: (name) => `Make mine say what ${name} says`,
  settleNo: 'This can only be changed by hand for now.',
};

const thingOf = (key) => COPY.things[key] || COPY.things.other;
const valueOf = (v) => (v === true ? COPY.values.yes : v === false ? COPY.values.no : COPY.values[v] || String(v));

/**
 * what a person reads, from `joinedView` (splice-pockets.mjs) for the pockets this device holds. `mine` is this network's root, `nameOf(root)` the name of a network.
 * -> { links: [{ name, state, why }], notes: [{ key, thing, mine: bool, sides: [{ name, value, mine }], canSettle }], doorHeld }
 */
export function modelOf(view, mine, nameOf) {
  const other = (l) => l.roots.find((r) => r !== mine) || l.roots[0];
  const why = (l) => (l.code === 'HALF' ? COPY.refused.half : l.code === 'FOUNDER' ? COPY.refused.changed : COPY.refused.other);
  const links = view.links.filter((l) => l.roots.includes(mine)).map((l) => ({ name: nameOf(other(l)), state: l.state, why: l.state === 'refused' ? why(l) : '' }));
  const pocket = view.pockets.find((p) => p.roots.includes(mine)), clashes = pocket ? pocket.clashes : [];
  const notes = clashes.map((c) => ({ key: c.key, thing: thingOf(c.key), sides: c.sides.map((s) => ({ name: s.root === mine ? 'This network' : nameOf(s.root), value: valueOf(s.value), mine: s.root === mine })), canSettle: c.key === 'audience', mine: c.sides.some((s) => s.root === mine) }));
  return { links, notes, doorHeld: !!pocket && pocket.blocked };
}

/** the sheet: what this network is joined with, the notes where the two disagree, and the steps. A `can` of false (a member, not the person who made the network) shows the line that says who can. */
export function spliceHtml(model, h, { can = true } = {}) {
  const { esc } = H(h), li = (s) => `<li>${esc(s)}</li>`;
  const state = model.links.length ? model.links.map((l) => `<div class="note">${esc(COPY.state[l.state](l.name, l.why))}</div>`).join('') : `<div class="note">${esc(COPY.none)}</div>`;
  const notes = model.links.some((l) => l.state === 'counts' || l.state === 'unseen')
    ? `<div class="gt">${esc(COPY.notesTitle)}</div>` + (model.notes.length
      ? model.notes.map((n) => `<div class="note">${esc(COPY.note(n.thing, n.sides))}</div>${n.mine && can ? (n.canSettle ? `<button class="btn" data-splice="settle" data-key="${esc(n.key)}">${esc(COPY.settle(n.sides.find((x) => !x.mine).name))}</button>` : `<div class="note">${esc(COPY.settleNo)}</div>`) : ''}`).join('') + `<div class="note">${esc(COPY.noteHow)}</div>` + (model.doorHeld ? `<div class="note">${esc(COPY.doorHeld)}</div>` : '')
      : `<div class="note">${esc(COPY.noNotes)}</div>`)
    : '';
  const btn = (act, label) => `<button class="btn" data-splice="${act}">${esc(label)}</button>`;
  const how = can
    ? `<ol>${COPY.steps.map(li).join('')}</ol><div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${['copy', 'offer', 'answer', 'accept'].map((a) => btn(a, COPY.actions[a])).join('')}</div><textarea data-splice-text rows="4" style="width:100%"></textarea>`
    : `<div class="note">${esc(COPY.onlyMaker)}</div>`;
  return `<div class="gt">${esc(COPY.title)}</div><div class="note" style="margin-bottom:8px">${esc(COPY.intro)}</div>${state}${notes}${how}`;
}

export function allWords() {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };   // functions are called below, with sample words
  walk(COPY);
  const sides = [{ name: 'This network', value: COPY.values.me }, { name: 'Home', value: COPY.values.others }];
  out.push(COPY.state.counts('Home'), COPY.state.unseen('Home'), COPY.state.refused('Home', COPY.refused.half), COPY.note(COPY.things.audience, sides), COPY.settle('Home'));
  return out;
}
