// subscribe.mjs: keeping a followed calendar up to date. Given what a calendar's address returned and the events already held for it, this says
// which events to add (new, or changed) and which to withdraw (the feed no longer has them). It only plans; it does not fetch or write, so a page
// and the helper can share it. An event's id comes from the calendar, the event's UID and its start, so reading the same feed again adds nothing.
import { parseEvents, keepNewest } from './dav.mjs';

export const SUB_MAX = 1500;   // how many events of one followed calendar are kept (the newest; the screen says so when there were more)

const FIELDS = ['title', 'start', 'end', 'allDay', 'place', 'notes', 'repeats', 'cancelled', 'cal'];
const norm = (v) => (v === undefined || v === null || v === false ? '' : String(v));
const unchanged = (held, body) => FIELDS.every((k) => norm(held[k]) === norm(body[k]));

/** held: the calendar's events as the page has them (each with `id`, the entry id `eid`, and the fields). idOf: text -> a stable id. */
export function planFeed({ text, source, held, idOf }) {
  const { kept: feed, found } = keepNewest(parseEvents(text), SUB_MAX), have = new Map(held.map((e) => [e.id, e])), keep = new Set(), add = [];
  for (const ev of feed) {
    const id = idOf(`${source.id}\u0000${ev.uid}\u0000${ev.start}`); keep.add(id);
    const body = { id, src: source.id, uid: ev.uid, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, place: ev.place, notes: ev.notes, repeats: ev.repeats, cancelled: ev.cancelled, cal: source.name };
    const was = have.get(id);
    if (!was || !unchanged(was, body)) add.push(body);
  }
  return { add, retract: held.filter((e) => !keep.has(e.id)).map((e) => e.eid), count: feed.length, found };
}
