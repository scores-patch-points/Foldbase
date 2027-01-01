// desk.mjs: SHE IS ONE MORE MEMBER OF A PERSON'S SPACE (their notes, files, tables), and hears it off one log. A courier that is not hers (Foldbase app/elinor/courier.mjs) is the only thing that syncs; it leaves
// on the desk, a folder, what is in the space and what was said to her, and takes back what she says. She touches nothing but that folder, so she can be shut off from every network but this computer's own.
//   desk/*.jsonl   the log (pharos entries, JSON lines, one file for each writer)
//     space.item    { item, hash, type, title, rows? }   an item as it now is; its text is desk/items/<hash>. The same item again replaces it. rows: a table as it is, desk/items/<rows>, for counting over it
//     space.gone    { item }                      it was deleted: what she worked out from the space is thrown away (it is all worked out again when asked)
//     space.message { id, chat, text }            something said to her
//     elinor.part   { re, blob }                 what she is doing and has said so far, as it comes (out lines, like elinor.reply's)
//     elinor.reply  { re, chat, blob }            what she says to it; the words are desk/blobs/<blob>, for the courier to take and remove
//     elinor.forgot { item }                      she has thrown away what she worked out since it went
// What she is handed is a list of files; no word of an item is written in the log, so deleting the file is deleting it here.
import fs from "node:fs"; import path from "node:path"; import { createHash } from "node:crypto";
export const KINDS = { "space.item": "INS·Figure", "space.gone": "NUL·Ground", "space.message": "INS·Figure", "space.look": "INS·Figure", "space.mark": "EVA·Figure", "elinor.part": "SIG·Ground", "elinor.reply": "REC·Ground", "elinor.forgot": "NUL·Ground" };
/** openDesk({ dir, P, writer }) → { entries, say, items, text, blob }: the desk, through the log library handed in */
export function openDesk({ dir, P, writer }) {
  fs.mkdirSync(path.join(dir, "blobs"), { recursive: true }); fs.mkdirSync(path.join(dir, "items"), { recursive: true });
  const open = () => { const h = P.open("desk", { dir, writer, members: false, format: "jsonl" }); for (const [k, c] of Object.entries(KINDS)) if (!P.hasKind(h, k)) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${k}`, body: { name: k, cell: c } }); return h; };
  const h = open(), entries = () => P.entries(h);
  const say = (kind, addr, body, of) => P.weave(h, { cell: KINDS[kind], kind, addr, body, ...(of ? { of } : {}) });
  /** the items as they now stand, in the order they first came, each with where its text is */
  function items() { const m = new Map(); for (const e of entries()) if (e.kind === "space.item") m.set(e.body.item, e.body); else if (e.kind === "space.gone") m.delete(e.body.item); return [...m.values()].map((b) => ({ ...b, file: path.join(dir, "items", b.hash), ...(b.rows ? { rowsFile: path.join(dir, "items", b.rows) } : {}) })).filter((b) => fs.existsSync(b.file)); }
  const blob = (text) => { const k = createHash("sha256").update(text).digest("hex"); fs.writeFileSync(path.join(dir, "blobs", k), text, { mode: 0o600 }); return k; }, read = (k) => { try { return fs.readFileSync(path.join(dir, "blobs", k), "utf8"); } catch { return null; } };
  return { entries, say, items, blob, read };
}
/** serveDesk({ desk, kinds, respond, forget, every }): answer what is said on the desk, one at a time, in the order it came. respond(chat, text) → the reply, an object; forget() throws away what was worked out. What was answered is read off the log, so a stop loses nothing and answers nothing twice */
export function serveDesk({ desk, respond, forget, quick = null, asks = "space.message", answers = "elinor.reply", every = 700, say = console.error }) {
  let busy = false, working = null, behind = Promise.resolve();
  // WHAT WAS ASKED BEFORE WAITS FOR NOBODY: quick(message) → { out, behind } at once, or null; what it still owes is done after, one at a time
  const answered = () => { if (!quick) return; try { const E = desk.entries(), done = new Set(E.filter((e) => e.kind === answers).map((e) => e.body.re)), gone = new Set(E.filter((e) => e.kind === "elinor.forgot").map((e) => e.body.gone)); if (E.some((e) => e.kind === "space.gone" && !gone.has(e.id))) return; /* first what has gone is forgotten */
    for (const m of E) if (m.kind === asks && !done.has(m.body.id) && m.body.id !== working) { const r = quick(m.body); if (!r) continue; desk.say(answers, `reply:${m.body.id}`, { re: m.body.id, chat: m.body.chat, blob: desk.blob(JSON.stringify({ re: m.body.id, out: r.out })), ms: 0 }, [m.id]); behind = behind.then(() => r.behind?.()).catch(say); } } catch (e) { say(e); } };
  const once = async () => {
    if (busy) return; busy = true;
    try {
      const E = desk.entries(), forgot = new Set(E.filter((e) => e.kind === "elinor.forgot").map((e) => e.body.gone)), lost = E.filter((e) => e.kind === "space.gone" && !forgot.has(e.id));
      if (lost.length && forget) { await forget(); for (const g of lost) desk.say("elinor.forgot", `forgot:${g.id}`, { gone: g.id }); }
      const done = new Set(desk.entries().filter((e) => e.kind === answers).map((e) => e.body.re)), next = desk.entries().find((e) => e.kind === asks && !done.has(e.body.id));
      if (!next) return; working = next.body.id;
      let reply, rest = null; const t0 = Date.now(), part = (out) => desk.say("elinor.part", `part:${next.body.id}:${Math.random()}`, { re: next.body.id, blob: desk.blob(JSON.stringify({ re: next.body.id, n: performance.now(), out })) }, [next.id]); try { ({ rest = null, ...reply } = (await respond(next.body, part)) ?? { none: true }); if (reply.none) reply = null; } catch (e) { say(e); reply = { text: "Something broke while I was answering." }; }
      if (reply) desk.say(answers, `reply:${next.body.id}`, { re: next.body.id, chat: next.body.chat, blob: desk.blob(JSON.stringify({ re: next.body.id, ...reply })) /* re: two same answers are two files, so taking one leaves the other */, ms: Date.now() - t0 }, [next.id]);
      await rest; // answered before it was read whole: only the next saying waits for the reading
    } catch (e) { say(e); } finally { busy = false; working = null; }
  };
  const timer = setInterval(() => { answered(); void once(); }, every); answered(); once(); return { once, stop: () => clearInterval(timer) };
}
