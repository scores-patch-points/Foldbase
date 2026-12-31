// lately.mjs: WHICH LANGUAGES TO MAKE READY (the owner, 2026-12-31: "not default to any given language"). The ones this person has been talking in, newest first, off the talk's log as the reader told them
// (`panini.language`); where nothing was said yet, the machine's own. What is read ahead to wake the parts is the day's date as the machine writes it in that language, so no sentence of any language is typed here.
// TYPED GAP: how many are made ready (two: a taught encyclopedia is some 250 MB on the disk, a grammar about 1 GB in memory) is hand-set.
import fs from "node:fs"; import path from "node:path";
const own = () => Intl.DateTimeFormat().resolvedOptions().locale;
/** lately({ P, hub, most }) → [{ language, tag }] */
export function lately({ P, hub, most = 2, locale = own() }) { const dir = path.join(hub, "talk"), out = []; if (fs.existsSync(dir)) for (const e of P.entries(P.open("reading", { dir, writer: "elinor" })).slice().reverse()) { const l = e.kind === "panini.language" && !String(e.body.source).endsWith("waking") && !["device", "host"].includes(e.body.evidence) ? e.body.language : null; if (l && !out.some((x) => x.language === l)) out.push({ language: l, tag: l }); if (out.length === most) break; }
  return out.length ? out : [{ language: new Intl.Locale(locale).language, tag: locale }]; }
/** the day's date, `n` days on, as it is written in a language */
export function dayIn(tag = own(), n = 0) { const at = new Date(Date.now() + n * 864e5), how = { dateStyle: "full" }; try { return new Intl.DateTimeFormat(tag, how).format(at); } catch { return new Intl.DateTimeFormat(own(), how).format(at); } }
