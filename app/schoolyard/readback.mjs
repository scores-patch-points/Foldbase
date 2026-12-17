// readback.mjs: feedback only as a person gets it: after saving, look at what newly appeared on the calendar, open it,
// and read it. Nothing here is told by the page's store.
const SHOWN = `[...document.querySelectorAll('[role=button]')].filter((x) => x.getBoundingClientRect().width > 0 && !x.closest('#stage'))`;
const SIGN = `(x) => x.textContent + '|' + (x.parentElement?.textContent || '').slice(0, 6) + '|' + x.getAttribute('style')`;
/** what is on the calendar now */
export const snapshot = (ev) => ev(`${SHOWN}.map(${SIGN})`);
/** -> { appeared, text } : the details of what is there now and was not before */
export async function lookAtNew(ev, driver, before, sleep) {
  const at = await ev(`(() => { const had = new Set(${JSON.stringify(before)}); const e = ${SHOWN}.filter((x) => !had.has((${SIGN})(x))).pop(); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(8, r.height / 2) }; })()`);
  if (!at) return { appeared: false, text: '' };
  await driver.click(at);
  await sleep(400);
  const text = await ev(`(() => { const w = [...document.querySelectorAll('.zz-modal, [role=dialog], dialog[open]')].pop(); return w ? [...w.querySelectorAll('[data-field]')].map((d) => d.dataset.field + ': ' + d.textContent).join('\\n') || w.innerText : ''; })()`);
  return { appeared: true, text };
}
/** which asked parts are in what was read, field by field as the window shows them */
export function judge(text, parts) {
  const line = (name) => (text.split('\n').find((l) => l.toLocaleLowerCase().startsWith(name)) || '').split(': ').slice(1).join(': ').trim().toLocaleLowerCase();
  const has = (field, v) => line(field) === String(v).toLocaleLowerCase();
  const out = {};
  if (parts.title) out.name = has('title', parts.title);
  if (parts.place) out.place = has('where', parts.place);
  if (parts.guest) out.guest = line('guests').split(', ').includes(parts.guest.toLocaleLowerCase());
  if (parts.start) out.start = has('start', parts.start);
  if (parts.end) out.end = has('end', parts.end);
  if (parts.repeat) out.repeat = has('repeats', parts.repeat);
  return out;
}
