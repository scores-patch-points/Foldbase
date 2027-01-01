// running-ui.mjs: the screen that shows what is running on each of the person's devices, and stops it there. Plain HTML builders over what running.mjs answers; the page supplies `esc`, `ic` and the handlers
// (runShow, runAct). Every word is in COPY. It says what was seen, and leaves the judgment to the person: "more than usual" is measured on that device's own past (running.mjs).
export const COPY = {
  title: 'What is running', back: 'Back to Devices', here: 'This device', look: 'Look again', looking: 'Looking…', none: 'Open Foldbase\u2019s desktop app on a computer to see what runs there.',
  busy: 'Busy: work is waiting', calm: 'Not busy', learning: (h) => `Learning what is normal: ${h} of 19 hours`, failed: 'That device did not answer.', cannot: 'This kind of computer cannot be looked at yet.',
  FAILS: 'KEEPS FAILING', ODD: 'WORTH A LOOK', ALL: 'EVERYTHING', LINE: 'HEAVY WORK, TAKING TURNS', JOBS: 'WORK SHARED BY YOUR DEVICES', done: (n, of) => `${n} of ${of} done`, near: (n) => `${n} running on this device`, away: (n) => `${n} on others`, runs: 'Running', waits: 'Waiting', OFF: 'TURNED OFF BY YOU',
  tries: (n) => `${n.toLocaleString('en')} tries, still failing`,
  why: { unusual: 'More than it has ever used', left: 'What started it is gone', back: 'You stopped it. It came back', job: 'The system starts it again. Turn it off to keep it off', new: '', '': '', kept: 'You said it is fine' },
  usual: (c) => `Most before: ${c}`, by: (n) => `Started by ${n}`, parts: (n) => `${n} parts`,
  stop: 'Stop', quiet: 'Turn off', keep: 'It\u2019s fine', wake: 'Turn on again',
  sureStop: (n, where, parts = 1) => `Stop ${n}${parts > 1 ? ` (${parts} parts)` : ''} on ${where}? What it had not saved is lost.`, sureQuiet: (n, where) => `Turn off ${n} on ${where}? It will not be started again until you turn it on.`,
  stopped: 'Stopped', still: 'It did not stop', gone: 'It had already ended', off: 'Turned off', on: 'Turned on', kept: 'Noted', refused: 'That one cannot be stopped from here.',
};
const size = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`);
const share = (now, cores) => `${Math.round((now / Math.max(1, cores)) * 100)}%`;
const ODD = new Set(['unusual', 'left', 'back']);

/** what one device answered, as a card list. `at`: which device, for the handlers */
export function answerHtml(a, at, { esc, ic }) {
  if (!a) return `<div class="card"><p class="note" role="status">${COPY.looking}</p></div>`;
  if (a.error) return `<div class="card"><p class="note" role="status">${a.error === 'cannot-look' ? COPY.cannot : COPY.failed}</p></div>`;
  const act = (what, name, word, cls = '') => `<button class="b g${cls}" data-at="${esc(at)}" data-do="${what}" data-name="${esc(name)}" aria-label="${esc(`${word}: ${name}`)}" onclick="runAct(this)">${word}</button>`;
  const row = (p) => {
    const again = p.why === 'back' && p.job, under = [again ? COPY.why.job : COPY.why[p.why], p.why === 'unusual' && p.usual ? COPY.usual(`${share(p.usual.cpu, a.cores)}, ${size(p.usual.memory)}`) : '', p.by ? COPY.by(p.by) : '', p.parts.length > 1 ? COPY.parts(p.parts.length) : ''].filter(Boolean).map(esc).join(' · ');
    return `<div class="lrow"><div class="lmain nrt">${ic('cpu')}<span><b>${esc(p.program)}</b>${under ? `<small>${under}</small>` : ''}</span><em>${share(p.now, a.cores)} · ${size(p.memory)}</em></div>${ODD.has(p.why) ? act('keep', p.program, COPY.keep) : ''}${p.fixed ? '' : again ? act('quiet', p.job, COPY.quiet) : act('stop', p.program, COPY.stop)}</div>`;
  };
  const list = (title, rows) => (rows.length ? `<div class="gt">${title}</div><div class="card stlist">${rows.join('')}</div>` : '');
  const odd = a.programs.filter((p) => ODD.has(p.why)), rest = a.programs.filter((p) => !ODD.has(p.why));
  return `<div class="card"><b>${a.load > 1 ? COPY.busy : COPY.calm}</b>${a.hours < 19 ? `<div class="note">${COPY.learning(a.hours)}</div>` : ''}</div>`
    + list(COPY.FAILS, a.jobs.map((j) => `<div class="lrow"><div class="lmain nrt">${ic('x')}<span><b>${esc(j.job)}</b><small>${COPY.tries(j.tries)}</small></span></div>${act('keep', j.job, COPY.keep)}${act('quiet', j.job, COPY.quiet)}</div>`))
    + list(COPY.LINE, a.line ? [...a.line.running.map((x) => [x, COPY.runs]), ...a.line.waiting.map((x) => [x, COPY.waits])].map(([x, w]) => `<div class="lrow"><div class="lmain nrt">${ic('cpu')}<span><b>${esc(x.what)}</b><small>${w}</small></span></div></div>`) : [])
    + list(COPY.JOBS, ((a.line && a.line.jobs) || []).map((j) => `<div class="lrow"><div class="lmain nrt">${ic('cpu')}<span><b>${esc(j.what)}</b><small>${[j.parts ? COPY.done(j.done, j.parts) : '', j.here ? COPY.near(j.here) : '', j.away ? COPY.away(j.away) : '', !j.here && !j.away && !(j.parts && j.done === j.parts) ? COPY.waits : ''].filter(Boolean).map(esc).join(' · ')}</small></span></div></div>`))
    + list(COPY.ODD, odd.map(row)) + list(COPY.ALL, rest.map(row))
    + list(COPY.OFF, (a.off || []).map((j) => `<div class="lrow"><div class="lmain nrt">${ic('x')}<span><b>${esc(j)}</b></span></div>${act('wake', j, COPY.wake)}</div>`));
}
/** the whole screen. `devices`: [{ id, name }], this one first when it can be looked at; `at`: the one shown; `answer`: what it said, or null while it is asked */
export function screenHtml({ devices, at, answer }, { esc, ic }) {
  const top = `<div class="tbar"><button class="tool tback" aria-label="${COPY.back}" title="Back" onclick="goSection('net')">${ic('arrow-left')}</button><h1>${COPY.title}</h1></div>`;
  if (!devices.length) return `${top}<div class="card"><p class="note">${COPY.none}</p></div>`;
  const pick = devices.map((d) => `<button class="b${d.id === at ? ' p' : ' g'}" aria-pressed="${d.id === at}" data-at="${esc(d.id)}" onclick="runShow(this.dataset.at)">${esc(d.name)}</button>`).join(' ');
  return `${top}<div class="card">${pick} <button class="b g" data-at="${esc(at)}" onclick="runShow(this.dataset.at)">${COPY.look}</button></div>${answerHtml(answer, at, { esc, ic })}`;
}
/** what to ask the device for a press, from what it last answered; null when that is no longer there */
export function orderFor(answer, what, name) {
  if (what === 'keep') return { do: 'keep', of: name };
  if (what === 'quiet' || what === 'wake') return { do: what, job: name };
  const p = answer && !answer.error && answer.programs.find((x) => x.program === name); return p ? { do: 'stop', program: name, parts: p.parts } : null;
}
export const said = (what, r) => (!r || r.error ? (r && r.error === 'not-this' ? COPY.refused : COPY.failed) : what === 'keep' ? COPY.kept : what === 'quiet' ? COPY.off : what === 'wake' ? COPY.on : r.left ? COPY.still : r.stopped ? COPY.stopped : COPY.gone);
