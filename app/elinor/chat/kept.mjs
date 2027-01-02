// kept.mjs: WHAT WAS ASKED BEFORE IS ANSWERED AT ONCE (the owner, 2027-01-01: "All questions asked a second time should be instant"). An answer is kept with what it stood on, and the same question is given it again, before
// anything is read, for as long as all of that still stands:
//   the words, the locale and how the asker wants to be answered
//   this edition of her: every part, dictionary and encyclopedia she was made of (`version`). Another edition answers anew
//   what was told in this talk, and the person's own texts that lie open to her: a word more or one file less, and it is worked out again
//   what came before, where the question leans on it ("when did he die?", or a name several things go by): then only where the same was said before it, or nothing else since it was last asked
// WHAT IS NEVER KEPT: what rests on the clock, on her own record or on an earlier talk; a telling, and going on with one; an answer in which something broke.
// WHERE IT IS KEPT: on her own log (`elinor.kept`, the lines themselves as a blob), so a new start has them too. An answer given while a person's own texts were open stays in memory only and goes when they do:
// no word of a note is written on a lasting log.
// A QUESTION THAT FOUND NOTHING is told so at once as well, and looked into again behind that (`none`). So is one whose answer was cut short by a slow or busy source (`cut` on its line, Tekne web.mjs): it may be second best, so it is on no log.
// TYPED GAPS: the same question in other words is another question here. An answer from the web is given again as it was until the edition changes; nothing looks whether the page has.
import path from "node:path"; import fs from "node:fs"; import { createHash } from "node:crypto";
const KIND = "elinor.kept", CELL = "INS·Figure", MOST = 2000 /* DECLARED: how many are held in memory */, sha = (x) => createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex");
const plain = (t) => String(t).normalize("NFC").split(/\s+/).filter(Boolean).join(" "); // regex-ok: blanks
const has = (r, f) => String(r.feats ?? "").split("|").includes(f), points = (r) => r.upos === "PRON" && !has(r, "PronType=Int") && !has(r, "PronType=Rel") || has(r, "PronType=Dem");
export const OFFERS = ["offer", "choose", "books"];
/** does a question lean on what was said before it: by the reader's marks, and by whether a name in it could have been another's. Unread, it is taken to */
export const leansOn = (rows, lines) => !rows?.length || rows.some(points) || lines.some((x) => x.tongue?.others?.length);
/** an answer with nothing in it */
export const empty = (lines) => !lines.some((x) => x.tongue && !x.tongue.unmet || x.found && !x.found.none && !x.found.gap || x.shelf?.answers?.length || x.shelf?.table || x.short || x.versions || x.answer || x.files || x.counted);
/** an answer that time cut short */
export const cutShort = (lines) => lines.some((x) => x.tongue?.cut);
const passing = (x) => "looking" in x || "thinks" in x || "free" in x || "recall" in x;
/** the files a door is made of, as one mark */
export const markOf = (dir) => sha(fs.readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort().map((f) => sha(fs.readFileSync(path.join(dir, f), "utf8"))));
/** openKept({ P, dir, version, talks }) → { find(ask) → { lines, none, language } or null, keep(ask, lines, how) → whether it was kept, heard(talk, text, heard), looked(id, lines), offers(id), told(talk), forget() }.
 *  ask: { talk, text, locale, mode, own, before }; own: the marks of the person's own texts open to her, [] where none is.
 *  how: { by: "settled" | "meant" | "found" | "never" (not to be kept) | null (nothing answered it), heard, language, offers: (id) → what was offered under it }. talks: the folder of the talk's log, for what was told in a talk before this start */
export function openKept({ P, dir, version, talks = null, say = console.error }) {
  const all = new Map(), told = new Map(), last = new Map(), pressed = new Map(); let h = null;
  const log = () => { if (h) return h; fs.mkdirSync(dir, { recursive: true }); h = P.open("kept", { dir, writer: "elinor", members: false }); if (!P.hasKind(h, KIND)) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${KIND}`, body: { name: KIND, cell: CELL } }); return h; };
  const put = (k, e) => { all.delete(k); all.set(k, e); while (all.size > MOST) all.delete(all.keys().next().value); };
  try { for (const e of P.entries(log())) if (e.kind === KIND && e.body.version === version) put(e.body.key, { ...e.body, lines: null }); } catch (e) { say("gap: what was answered before could not be read: " + String(e?.message ?? e).split("\n")[0]); }
  /* what was told in a talk: each saying that claimed something. Of a talk from before this start, every saying that is not a question kept here */
  const toldIn = (talk) => { if (told.has(talk)) return told.get(talk); let L = []; const f = talks && path.join(talks, "elinor.phb"); if (f && fs.existsSync(f)) try { const asked = new Set([...all.values()].map((e) => e.text)); L = P.fileEntries(f).entries.filter((e) => e.kind === "instance.saying" && e.body.source === `asker:${talk}`).map((e) => sha(plain(e.body.text))).filter((t) => !asked.has(t)); } catch (e) { say("gap: what was told before could not be read: " + String(e?.message ?? e).split("\n")[0]); L = [String(Math.random())]; } told.set(talk, L); if (told.size > 200) told.delete(told.keys().next().value); return L; };
  const keyOf = (a) => sha([plain(a.text), a.locale ?? null, !!a.mode?.quick, !!a.mode?.always, version, toldIn(a.talk), [...(a.own ?? [])].sort()]);
  const linesOf = (e) => { if (!e.lines) { const r = log(); e.lines = JSON.parse(P.getBlob(r, e.blob).toString("utf8")); } return e.lines; };
  const write = (k, e) => { if (e.own || e.cut) return; try { const r = log(), { lines, own, blob, soon, cut, ...b } = e; P.weaveUnchained(r, { cell: CELL, kind: KIND, addr: `kept:${k}`, body: { ...b, key: k, version, blob: P.putBlob(r, Buffer.from(JSON.stringify(lines))) } }); } catch (x) { say("gap: an answer was not kept on the log: " + String(x?.message ?? x).split("\n")[0]); } };
  return {
    find(a) { const k = keyOf(a), e = all.get(k), again = last.get(a.talk) === k; if (!e || (e.leans && !again && e.before !== sha(a.before ?? ""))) return null; try { const lines = linesOf(e); last.set(a.talk, k); return { lines, none: e.none, language: e.language, offers: e.offers, key: k }; } catch (x) { all.delete(k); say("gap: an answer kept could not be read: " + String(x?.message ?? x).split("\n")[0]); return null; } },
    /** the key is taken before the question is heard: what it stood on is how things were then */
    at: (a) => { const k = keyOf(a); last.set(a.talk, k); if (last.size > 200) last.delete(last.keys().next().value); return k; },
    keep(k, a, said, { by = null, heard = null, language = null, offers = () => null, soon = false /* it is still being read: in memory only, until that is done */ } = {}) {
      const S = heard?.said ?? [], lines = said.filter((x) => !passing(x)); const no = () => { all.delete(k); return false; }; if (by === "never" || !lines.length || lines.some((x) => x.error)) return no();
      if (S.some((s) => s.clock || s.again || s.recalled || s.herself) || heard?.recall) return no();
      if (!by && !S.some((s) => s.act === "question")) return no(); /* nothing answered it, and it asked nothing */
      const O = {}; for (const x of lines) for (const n of OFFERS) if (x[n]?.id) { const o = offers(x[n].id); if (o) O[x[n].id] = { sends: o.sends, quick: !!o.quick }; }
      const e = { text: sha(plain(a.text)), leans: leansOn(heard?.rows, lines), before: sha(a.before ?? ""), none: by !== "settled" && by !== "meant" && (empty(lines) || cutShort(lines)), cut: cutShort(lines), language: language ?? heard?.language ?? null, offers: O, lines, own: !!a.own?.length, soon }, was = all.get(k);
      if (was?.cut && !empty(linesOf(was)) && empty(lines)) return true; /* looked for again and not found this time: what was found stays */
      put(k, e); for (const id of Object.keys(O)) pressed.set(id, k); while (pressed.size > 400) pressed.delete(pressed.keys().next().value);
      if (!soon && (!was || was.soon || was.cut || was.leans !== e.leans || was.before !== e.before || P.canonical(linesOf(was)) !== P.canonical(JSON.parse(JSON.stringify(lines))))) write(k, e); return true; },
    /** what came of a press takes the place of the offer: asked again, it is what is given */
    looked(id, said) { const k = pressed.get(id), e = k && all.get(k), lines = said.filter((x) => !passing(x)); if (!e || !lines.length || lines.some((x) => x.error || OFFERS.some((n) => x[n])) || empty(lines)) return; const n = { ...e, lines: [...linesOf(e).filter((x) => !OFFERS.some((y) => x[y])), ...lines], none: cutShort(lines), cut: cutShort(lines), offers: {} }; put(k, n); write(k, n); },
    named: (id, k) => { pressed.set(id, k); },
    /** whether anything was told in this talk */
    told: (talk) => toldIn(talk).length > 0,
    heard(talk, text, r) { const L = toldIn(talk); if (r?.said?.some((s) => s.act === "statement" && s.asserted)) L.push(sha(plain(text))); },
    /** a person's own text has gone: nothing that was said while it lay open is held any longer */
    forget() { for (const [k, e] of all) if (e.own) all.delete(k); },
  };
}
