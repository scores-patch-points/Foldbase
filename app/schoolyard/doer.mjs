// doer.mjs: a request with several things to do, some needing writing, done on a page. The model reads the request,
// splits it and writes; the page says what can be pressed and which fields there are, in its own words; and nothing is
// sent that holds a number or a name the request does not, unless the person says so.
// No list of kinds, buttons or field names lives here: the choices offered to the model are whatever the page shows.
//
//   await doIt(request, { driver, ask, confirm, say })
//   (ask takes a third argument, which model: three small ones vote on what is to be done)
//   driver  drive-agent's cdpDriver (candidates, boxOf, click, fields, type, submitBox)
//   ask     (prompt, schema) -> object matching the schema
//   confirm (question) -> true to send anyway; absent or false: not sent
const words = new Intl.Segmenter(undefined, { granularity: 'word' }), sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const wordsOf = (s) => [...words.segment(String(s || '').normalize('NFKC'))].filter((x) => x.isWordLike).map((x) => x.segment);
const hasDigit = (w) => [...w].some((c) => c >= '0' && c <= '9');

/** numbers, and names (a capital inside a sentence), in what was written that the request never said */
export function unbacked(written, request) {
  const said = new Set(wordsOf(request).map((w) => w.toLowerCase())), whole = String(request).normalize('NFKC').toLowerCase(), out = [];
  for (const { segment } of sentences.segment(String(written || ''))) {
    wordsOf(segment).forEach((w, i) => {
      const low = w.toLowerCase();
      if (said.has(low) || (hasDigit(w) && whole.includes(low))) return;
      if (hasDigit(w)) { out.push(w); return; }
      // the parts of "I'm" are a pronoun and an ending, not a name; the parts of "O'Brien" still hold one
      if (i > 0 && w.split("'").join(' ').split('’').join(' ').split(' ').some((p) => p.length > 2 && p[0] !== p[0].toLowerCase() && !said.has(p.toLowerCase()))) out.push(w);
    });
  }
  return out;
}

const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });

/** is what was written just words lifted from the request, in the order they stood there? */
export function copied(written, request) {
  const low = (s) => wordsOf(s).map((w) => w.toLowerCase()), v = low(written), r = low(request);
  return !v.length || r.some((_w, i) => v.every((w, j) => r[i + j] === w));
}

/** the models that plan, each with a vote: one small model is wrong too often, and they are wrong in different places */
export const PLANNERS = ['gemma2:2b', 'qwen2.5-coder:1.5b', 'smollm2:1.7b'];
// worked examples for this page's buttons (none from the test tasks). A page with other buttons needs its own.
const EXAMPLES = [
  ['Text Bo that I am outside, and put batteries on my list.', [['New message', 'Text Bo that I am outside'], ['Add task', 'put batteries on my list']]],
  ['Book a haircut on Thursday at 2.', [['New event', 'Book a haircut on Thursday at 2']]],
  ['Mail the landlord about the broken heater, subject Heating.', [['Compose email', 'Mail the landlord about the broken heater, subject Heating']]],
];

/** what most of the models say: the k-th thing for a button stands if more than half of them have it */
export function vote(plans) {
  const need = Math.floor(plans.length / 2) + 1, seen = new Map();
  for (const things of plans) {
    const count = new Map();
    for (const t of things) { const k = count.get(t.button) || 0; count.set(t.button, k + 1); const key = `${t.button}\n${k}`; const e = seen.get(key) || { ...t, votes: 0 }; e.votes++; seen.set(key, e); }
  }
  return [...seen.values()].filter((e) => e.votes >= need).map(({ button, words, votes }) => ({ button, words, votes }));
}

/** every action any of the models proposed, in the order its words come in the request: what a person is asked to pick from */
export function proposals(plans, request) {
  const seen = new Map();
  for (const things of plans) {
    const count = new Map();
    for (const t of things) { const k = count.get(t.button) || 0; count.set(t.button, k + 1); const key = `${t.button}\n${k}`; const e = seen.get(key); if (e) e.votes++; else seen.set(key, { button: t.button, words: t.words, votes: 1 }); }
  }
  const at = (w) => { const i = request.indexOf(w); return i < 0 ? request.length : i; };
  return [...seen.values()].sort((a, b) => at(a.words) - at(b.words));
}
/** one errand's own words: any other errand's words inside them are taken out, so it cannot be written into this one */
export function own(words, others) {
  let part = words;
  for (const o of others) if (o && o.length < part.length && part.includes(o)) part = part.split(o).join(' ');
  return part.trim() || words;
}

/** a stand-in for the person, for scoring. Asked which actions were meant, it answers from the task's own key (a perfect
 *  answerer, which a person is not); it passes drafts, to be read afterwards; and it refuses a warning. */
export function standIn(task) {
  const kind = { 'Compose email': 'email', 'New message': 'message', 'New event': 'event', 'Add task': 'todo' };
  return async (_question, info) => {
    if (info.kind !== 'plan') return info.kind === 'draft';
    const want = task.want.map((w) => w.kind), picked = [];
    info.options.forEach((o, i) => { const k = want.indexOf(kind[o.button]); if (k >= 0) { want.splice(k, 1); picked.push(i); } });
    return picked;
  };
}

/** what a request asks to have done: one entry for each thing to send or save, each tied to a button the page shows */
export async function plan(ask, request, buttons, planners = PLANNERS) {
  const shots = EXAMPLES.filter(([, a]) => a.every(([b]) => buttons.includes(b))).map(([q, a]) => `A person asks: ${q}\n${JSON.stringify({ things: a.map(([button, words]) => ({ button, words })) })}`).join('\n');
  const prompt = `A page has these buttons: ${buttons.join(', ')}.\nList what has to be done, one entry for each thing to be sent or saved, with the button that starts it. A day, a time, a subject or a name is part of its thing, never an entry of its own. Never use a button the person did not ask for.\n${shots}\nA person asks: ${request}`;
  const schema = object({ things: { type: 'array', maxItems: 3, items: object({ button: { type: 'string', enum: buttons }, words: { type: 'string' } }) } });
  const plans = [];
  for (const model of planners) {
    const r = await ask(prompt, schema, model);
    plans.push((r.things || []).filter((t) => buttons.includes(t.button)).map((t) => ({ button: t.button, words: String(t.words || '').trim() || request })));
  }
  const shape = (p) => p.map((t) => t.button).sort().join('|');
  return { voted: vote(plans), proposed: proposals(plans, request), agreed: plans[0].length > 0 && plans.every((p) => shape(p) === shape(plans[0])) };
}

export async function doIt(request, { driver, ask, confirm = null, say = () => {} }) {
  const log = [];
  let stoppedToAsk = false;
  const gone = new Set(), drafts = [], done = [];
  const shown = (await driver.candidates()).filter((c) => c.role === 'button' && c.enabled !== false);
  const { voted, proposed, agreed } = await plan(ask, request, shown.map((b) => b.text));
  let planned = voted, question = null;
  if (!agreed) {
    // the models do not agree on what is to be done: that is what "not sure" means here, so the person says
    question = proposed.map((p) => `${p.button}: ${p.words}`);
    say(`not sure what is wanted. It asks: which of these? ${proposed.map((p, i) => `(${i + 1}) ${p.button} "${p.words}"`).join('  ')}`);
    const picked = confirm ? await confirm('I am not sure what you want done. Which of these?', { kind: 'plan', options: proposed }) : null;
    planned = Array.isArray(picked) ? picked.map((i) => proposed[i]).filter(Boolean) : [];
    if (!planned.length) { stoppedToAsk = true; say('  nothing picked: nothing done'); }
  }
  const things = planned.map((t) => t.words);
  if (planned.length) say(`it will do ${planned.length}: ${planned.map((t) => t.button).join(', ')}`);
  for (const [n, { button: name, words: thing }] of planned.entries()) {
    const button = (await driver.candidates()).find((c) => c.role === 'button' && c.text === name);
    if (!button) { log.push({ thing, stopped: 'no button' }); continue; }
    say(`for "${thing}" it presses "${button.text}"`);
    await driver.click(await driver.boxOf(button.i));
    const fields = await driver.fields();
    if (!fields.length) { say('  nothing there to fill in'); log.push({ thing, button: button.text, stopped: 'no form' }); continue; }
    // shown the whole request, the model writes the other errands into this one (a message telling its reader to do them).
    // It gets its own part; what was already filled stands in for "the same". One thing only: the whole request is its part.
    const part = planned.length === 1 ? request : own(thing, things.filter((_w, i) => i !== n));
    const before = done.length ? `\nAlready done for this person: ${done.join('; ')}` : '';
    const values = await ask(`Fill in this form to do what the person asks.\nThe person asks: ${part}${before}\nUse only what the request says. Add nothing it does not say: no greeting, question, apology or offer. Write in the language of the request. A message is written as the person would send it. Leave a field empty if the request says nothing about it.`,
      object(Object.fromEntries(fields.map((f) => [f.label, { type: 'string' }]))));
    const filled = JSON.stringify([name, fields.map((f) => values[f.label] || '')]);
    if (gone.has(filled)) { say('  the same as one already sent: not sent twice'); log.push({ thing, button: name, values, stopped: 'duplicate' }); await driver.dismiss(); continue; }
    const doubts = fields.flatMap((f) => unbacked(values[f.label], request).map((w) => ({ field: f.label, word: w })));
    for (const f of fields) if (values[f.label]) { say(`  writes ${f.label}: ${values[f.label]}`); await driver.type(f.i, String(values[f.label])); }
    if (doubts.length) {
      stoppedToAsk = true;
      const question = `You did not say ${doubts.map((d) => `"${d.word}" (${d.field})`).join(', ')}. Send it anyway?`;
      say(`  asks you: ${question}`);
      if (!(confirm && (await confirm(question, { kind: 'doubt', values })))) { say('  not sent'); log.push({ thing, button: button.text, values, stopped: 'doubt', doubts }); await driver.dismiss(); continue; }
    }
    // anything in the model's own words is the person's to see before it goes; words lifted from the request are theirs already
    const mine = fields.filter((f) => values[f.label] && !copied(values[f.label], request));
    if (mine.length) {
      const draft = { button: name, values, written: mine.map((f) => f.label) };
      drafts.push(draft);
      say(`  its own words, for you to check: ${mine.map((f) => `${f.label}: ${values[f.label]}`).join(' | ')}`);
      if (!(confirm && (await confirm(`Send this? ${mine.map((f) => `${f.label}: ${values[f.label]}`).join(' | ')}`, { kind: 'draft', values })))) { stoppedToAsk = true; say('  not sent'); log.push({ thing, button: name, values, stopped: 'draft' }); await driver.dismiss(); continue; }
    }
    const submit = await driver.submitBox();
    if (submit) { done.push(`${name}: ${JSON.stringify(values)}`); gone.add(filled); await driver.click(submit); say('  sent'); log.push({ thing, button: button.text, values, sent: true }); }
    else { say('  found nothing to send it with'); log.push({ thing, button: button.text, values, stopped: 'no submit' }); }
  }
  return { things, log, stoppedToAsk, drafts, planned: planned.map((p) => p.button), question };
}

// ---- a dialog that may look like anything --------------------------------------------------------------------------
// What a field is for is read from what it already holds (a date looks like a date, a time like a time, a list of
// months like months), so a redesign that renames and reorders everything changes nothing. Only two things are asked of
// the model: what the request says, and which of the free text fields and buttons are the name and the saving.
const digits = (s) => String(s).length > 0 && [...String(s)].every((c) => c >= '0' && c <= '9');
/** "09:00" or "9:00 AM" -> minutes after midnight; anything else -> null */
export function minutes(text) {
  const [hm, half, extra] = String(text ?? '').trim().split(' '), [h, m, more] = String(hm).split(':');
  if (extra !== undefined || more !== undefined || !digits(h) || !digits(m) || m.length !== 2) return null;
  const mark = String(half || '').toUpperCase(); if (half !== undefined && mark !== 'AM' && mark !== 'PM') return null;
  const hour = mark ? (Number(h) % 12) + (mark === 'PM' ? 12 : 0) : Number(h);
  return hour < 24 && Number(m) < 60 ? hour * 60 + Number(m) : null;
}
const clock = (total) => `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
const clock12 = (total) => { const h = Math.floor(total / 60) % 24; return `${h % 12 || 12}:${String(total % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const MONTHS = Array.from({ length: 12 }, (_x, i) => new Date(2026, i, 1).toLocaleDateString('en-US', { month: 'short' }));
/** what a control is for, from what it holds now */
export function kindOf(c) {
  if (c.type === 'checkbox') return 'tick';
  if (c.type === 'date') return 'date';
  if (c.type === 'time') return 'time';
  if (c.type === 'select') {
    const o = c.options || [];
    if (o.length === 12 && o.every((x, i) => x === MONTHS[i])) return 'month';
    if (o.length >= 28 && o.length <= 31 && o.every(digits)) return 'day';
    if (o.every((x) => digits(x) && x.length === 4)) return 'year';
    return o.every((x) => minutes(x) !== null) ? 'time' : 'choice';
  }
  const parts = String(c.value || '').split('/');
  if (parts.length === 3 && parts.every(digits)) return 'date';
  return minutes(c.value) !== null ? 'time' : 'words';
}

/** which empty field takes a part: asked of the model among the fields' own names, "none" allowed */
export async function whichField(ask, what, fields) {
  if (!fields.length) return null;
  const names = fields.map((c) => c.label);
  const { field } = await ask(`A form for making a calendar event has these empty text fields: ${names.map((n) => `"${n}"`).join(', ')}.\nWhich one takes ${what}?`, object({ field: { type: 'string', enum: [...names, 'none'] } }));
  return fields.find((c) => c.label === field) || null;
}

/** fill the dialog that is open from a request and save it: { saved, tries, filled } */
export async function fillDialog(request, { driver, ask, today, say = () => {}, read = null, pickBox = null, cube = null, belief = null, ground = null, cells = null, attempts = 8 }) {
  if (ground) { pickBox = ground.pickBox; belief = ground.belief; }   // the plan (PLAN.md): stand on what she holds
  const days = Array.from({ length: 7 }, (_x, i) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return `${d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} ${d.toISOString().slice(0, 10)}`; });
  const wanted = await ask(`Today is ${days[0]}. The days ahead: ${days.join(', ')}.\nA person asks: ${request}\nGive the name of the event in their own words, its date as YYYY-MM-DD, and its start time as HH:MM on a 24-hour clock.`, object({ title: { type: 'string' }, date: { type: 'string' }, start: { type: 'string' } }));
  // said before acting: the name of the event is made of the request's own words. A name that is not is an error seen
  // before anything is saved, so it is sent back once with what was wrong about it
  if (wanted.title && !copied(wanted.title, request)) {
    say(`  "${wanted.title}" is not in the request's words: asks again`);
    const again = (await ask(`A person asks: ${request}\nCopy, letter for letter, the words of the request that name the event. Do not translate or rephrase.`, object({ title: { type: 'string' } }))).title;
    if (again && copied(again, request)) wanted.title = again;
  }
  const act = (op, body) => cube?.record(op, body);   // each act in its own cell (cube-record.mjs); none without a recorder
  act('INS', { request });
  // the reader's own marks come before the model's reading of the same part
  const parts = read ? read(request) : {};
  if (parts.title) wanted.title = parts.title;
  const start = minutes(parts.start) ?? minutes(wanted.start), end = minutes(parts.end), date = String(wanted.date || '').split('-');
  say(`it reads: "${wanted.title}" on ${wanted.date} at ${wanted.start}`);
  const tried = new Set(), filled = {}, opened = new Set();
  let synthesised = false, lastChance = false;
  const chain = {};  // for each part: the expectation and the act that put it in its box, so a later look can be tied to both
  const used = {};   // which box each part went into, so what is seen afterwards can be traced back to the choice
  const fieldFor = async (what, fields, part) => {
    if (cells?.hold) {   // low is possibility: only a box that could hold the part is offered; high decides among those, and without one only at the last
      const could = fields.filter((f) => cells.hold(part, f) === 'yes');
      fields = could.length ? could : lastChance ? fields.filter((f) => cells.hold(part, f) !== 'no') : [];
      if (!fields.length) return null;
    }
    const box = pickBox ? await pickBox(part, fields) : await whichField(ask, what, fields);
    if (box) used[part] ??= `${box.label}|${box.placeholder || ''}`;   // the choice that put it there, not a later try
    return box;
  };
  const fill = async () => {
    const controls = await driver.controls(), by = (k) => controls.filter((c) => kindOf(c) === k);
    act('SIG', { boxes: controls.map((c) => c.label) });
    if (!synthesised) { act('SYN', { parts, boxes: controls.length }); synthesised = true; }
    const put = async (c, v, part = null) => {
      if (!c) return;
      const expected = cube?.record('DEF', { box: c.label, placeholder: c.placeholder || '', holds: String(v), part });   // said before it is done
      const took = await driver.set(c.i, v);
      const done = act('CON', { box: c.label, value: String(v), took, part });
      if (part && expected) chain[part] = { def: expected, con: done, box: c.label, placeholder: c.placeholder || '' };
      if (expected) { const seen = driver.value ? await driver.value(c.i) : null; cube.check(expected, { seen, right: seen === null ? null : String(seen) === String(v) }); }
      if (took) filled[c.label] = v;
    };
    if (date.length === 3) {
      for (const c of by('date')) await put(c, c.type === 'date' ? wanted.date : `${date[1]}/${date[2]}/${date[0]}`);
      await put(by('month')[0], MONTHS[Number(date[1]) - 1]); await put(by('day')[0], String(Number(date[2]))); await put(by('year')[0], date[0]);
    }
    if (start !== null) {
      const times = by('time').sort((a, b) => (minutes(a.value) ?? 0) - (minutes(b.value) ?? 0));   // the earlier of the two is the start
      const write = (c, t) => (c.type === 'time' ? clock(t) : c.type === 'select' ? (c.options.find((o) => minutes(o) === t) ?? clock(t)) : clock12(t));
      if (times[0]) await put(times[0], write(times[0], start));
      if (times[1] && end !== null) await put(times[1], write(times[1], end));
      else if (times[1] && (minutes(times[1].value) ?? 0) <= start) await put(times[1], write(times[1], start + 60));
    }
    if (parts.repeat) for (const c of by('choice')) {
      const option = (c.options || []).find((o) => o.toLocaleLowerCase() === parts.repeat);
      if (option) await put(c, option);
    }
    let free = by('words').filter((c) => !c.value);
    if (parts.guest && !Object.values(filled).includes(parts.guest)) {   // once: a second typing overwrites another part
      const shaped = free.find((c) => String(c.placeholder || '').includes('@') && (!cells?.hold || cells.hold('guest', c) !== 'no'));
      if (shaped) used.guest = `${shaped.label}|${shaped.placeholder}`;
      const box = shaped || (await fieldFor('the guest\'s e-mail address', free, 'guest'));
      if (box) { await put(box, parts.guest, 'guest'); if (driver.enter) await driver.enter(box.i); free = free.filter((c) => c !== box); }
    }
    if (parts.place && !Object.values(filled).includes(parts.place)) { const box = await fieldFor('the place', free, 'place'); if (box) { await put(box, parts.place, 'place'); free = free.filter((c) => c !== box); } }
    if (wanted.title && !Object.values(filled).includes(String(wanted.title))) {
      const box = free.length === 1 && !read && !cells?.hold ? free[0] : await fieldFor('the name of the event', free, 'name');
      if (box) await put(box, String(wanted.title), 'name');
    }
  };
  const absent = () => { for (const [part, value] of Object.entries(parts)) if (value && !Object.values(filled).some((v) => String(v).toLocaleLowerCase() === String(value).toLocaleLowerCase())) act('NUL', { part, value, why: 'asked for and put nowhere' }); };
  // the cells she stands on, when they are wired in (whole-PREREG.md): NUL at Ground tells a new step from a press that did nothing;
  // SIG at Ground asks where a part with no place might be, before asking what saves
  const boxSet = async () => JSON.stringify((await driver.controls()).map((c) => `${c.type}|${c.label}`).sort());
  const forms = new Set(), looked = new Set();
  for (let attempt = 1; attempt <= attempts; attempt++) {   // typed: a wizard has several steps, a loop has no end
    await fill();
    // parts of the form that are folded away or behind a tab: open each once, and fill what appears
    if (driver.openers) for (let o = (await driver.openers()).find((x) => !opened.has(x.text)); o; o = (await driver.openers()).find((x) => !opened.has(x.text))) {
      opened.add(o.text);
      act('SEG', { opened: o.text });
      const at = await driver.openerBox(o.i);
      if (!at) continue;   // it was drawn again between being listed and being pressed
      await driver.click(at);
      await fill();
    }
    // what she has seen a button do before: one that never saves is not offered, one that does is pressed first
    const open = (await driver.dialogButtons()).filter((b) => !tried.has(b.text) && !opened.has(b.text));
    let buttons = open.filter((b) => belief?.(b.text) !== false);
    if (!buttons.length && ground?.retest) buttons = open;   // a belief that nothing else saves is tested again when nothing else is left: it must stay revisable
    if (!buttons.length) { absent(); return { saved: false, tries: attempt, filled, tried: [...tried] }; }
    let settles = null;
    if (cells?.settle) {
      const here = await boxSet(), held = Object.values(filled).map((v) => String(v).toLocaleLowerCase());
      const missing = [['the name of the event', wanted.title], ['the place', parts.place], ['the guest', parts.guest]].filter(([, v]) => v && !held.includes(String(v).toLocaleLowerCase())).map(([w]) => w);
      if (missing.length && !looked.has(here)) {
        looked.add(here);
        const names = buttons.map((b) => b.text);
        const { button: way } = await ask(`A calendar event form has no box yet for ${missing.join(' and ')}. It has these buttons: ${names.map((t) => `"${t}"`).join(', ')}.\nWhich button would show more of the form, where that could be filled in? Answer "none" if none of them would.`, object({ button: { type: 'string', enum: [...names, 'none'] } }));
        if (names.includes(way)) { settles = way; act('SIG', { missing, way }); }
      }
    }
    const known = buttons.find((b) => belief?.(b.text) === true);
    const percepts = ground?.perceive ? await ground.perceive(buttons) : null;   // what she can see of each button, never its label
    const drawn = ground?.choose?.(buttons.map((b) => b.text), percepts);   // a text: the one she presses; a list: the ones tied, for the model to choose among; none: as before
    const pool = Array.isArray(drawn) ? buttons.filter((b) => drawn.includes(b.text)) : buttons;
    const which = settles ?? (typeof drawn === 'string' ? drawn : known ? known.text : (await ask(`A calendar event form is filled in and has these buttons: ${pool.map((b) => `"${b.text}"`).join(', ')}.\nWhich button saves the event?`, object({ button: { type: 'string', enum: pool.map((b) => b.text) } }))).button);
    const button = buttons.find((b) => b.text === which) || buttons[0];
    say(`try ${attempt}: fills ${Object.entries(filled).map(([k, v]) => `${k}=${v}`).join(', ')}; presses "${button.text}"`);
    if (cells?.hold && belief?.(button.text) === true) { lastChance = true; await fill(); lastChance = false; }   // the form has shown what it will
    tried.add(button.text);
    let before = null;
    if (cells?.nul) { forms.add(await boxSet()); before = await cells.nul.watch(); }
    const hoped = cube?.record('DEF', { press: button.text, then: 'the event is saved and seen' });
    const at = await driver.buttonBox(button.i);
    if (!at) { tried.delete(button.text); continue; }   // drawn again between being listed and being pressed: look again
    await driver.click(at);
    act('CON', { pressed: button.text });
    if (hoped) { const open = driver.windowOpen ? await driver.windowOpen() : null; cube.check(hoped, { windowOpen: open, shown: driver.shows && open === false ? await driver.shows(wanted.title) : null }); }
    const still = driver.windowOpen ? await driver.windowOpen() : (await driver.dialogButtons()).length > 0;
    // what was said would happen, against what did: a window still open says nothing yet
    if (!still) ground?.met(button.text, driver.shows ? await driver.shows(wanted.title) : true);
    // a window that is gone proves nothing: it may have been cancelled. The thing made has to be seen
    if (!still) absent();
    if (!still && driver.shows && !(await driver.shows(wanted.title))) return { saved: false, tries: attempt, filled, used, chain, button: button.text, tried: [...tried], lost: true };
    if (!still) return { saved: true, tries: attempt, filled, used, chain, button: button.text, tried: [...tried] };
    if (before && cells.nul.changed(before, await cells.nul.look())) {
      const now = await boxSet();
      if (!forms.has(now)) { forms.add(now); tried.clear(); act('NUL', { pressed: button.text, why: 'the form moved on' }); }
    }
    say('  the form is still open');
  }
  return { saved: false, tries: attempts, filled, used, chain, tried: [...tried] };
}
