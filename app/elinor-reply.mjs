// elinor-reply.mjs: her door's lines as the text one reply shows. Used where her door is a program on this computer (elinor-chat.mjs) and where it runs in this browser (native/client.mjs).
/** a line that only says what she is doing, as a few words ('' when it has none to show); null when the line is something she says */
export function doingOf(r) {
  if (r.reading) return `Reading ${r.reading.title ?? ''}…`;
  if ('looking' in r) return String(r.looking ?? '');
  const t = r.thinks; if (!t) return null;
  if (t.t || t.heard) return String(t.t || t.heard);
  if (t.read) return `Read ${t.read.title ?? t.read.url ?? ''}`;
  const at = t.found || t.passed; return at?.t ? `“${at.t}”` : '';
}
/** what her door streams back, one JSON object a line, as the text one reply shows. The kinds are those of her own page (page.html); one this does not know is passed over, and a reply of nothing else says so. */
export function replyOf(lines) {
  const out = []; let tale = '', card = -1; const held = new Map();
  for (const r of lines) {
    if (r.reading || 'looking' in r || r.begin || r.thinks || r.free || r.books) continue;
    const S = r.short ?? r.found?.short;
    if (S) { const t = shortText(S); if (card < 0) card = out.push(t) - 1; else out[card] = t; }   // the same answer again, further checked, takes its place
    else if (r.tongue) { const X = r.tongue, t = tongueText(X), k = (X.held || X.hunted) && !X.unmet ? X.url : null; if (k && held.has(k)) out[held.get(k)] = t; else { const n = out.push(t) - 1; if (k) held.set(k, n); } }
    else if (r.beside) out.push(r.beside.map((b) => `“${b.t}”\n\n${link([b.author, b.title, b.year].filter(Boolean).join(', '), b.url)}`).join('\n\n'));
    else if (r.versions) out.push(versionsText(r.versions));
    else if (r.choose) out.push(r.choose.further ? 'I found nothing for that quickly.' : 'I don’t know this yet.');   // her own page's words; the choice itself is shown as buttons
    else if (r.found) out.push(foundText(r.found));
    else if (r.shelf) out.push(shelfText(r.shelf));
    else if (r.offer) continue;   // shown as a button, with the words that would be sent
    else if (r.answer && r.answer.text) out.push(`${r.answer.text}\n\nFrom: ${r.answer.from}`);
    else if (r.error) out.push('I could not finish that. Ask again.');
    else if (r.answer || r.note) out.push(String((r.answer && r.answer.gap) ?? r.note ?? ''));
    else if (r.gap) out.push(`I stopped: ${r.gap}`);
    else if (r.recall) out.push(`«${r.recall.text}»\n\n${r.recall.yours ? 'you' : r.recall.source}, ${r.recall.at}`);
    else if (r.text) tale += (tale ? (r.para ? '\n\n' : ' ') : '') + r.text;
  }
  if (tale) out.unshift(tale);
  return out.filter(Boolean).join('\n\n').trim();
}
const web = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };
const link = (name, url) => (web(url) ? `[${String(name || new URL(url).hostname).replaceAll(']', ')')}](${new URL(url).href.replaceAll('(', '%28').replaceAll(')', '%29')})` : String(name ?? ''));
const host = (u) => link(new URL(u).hostname, u);
const inMarks = (t) => `“${String(t).replace(/^[“"]|[”"]$/g, '')}”`;   // regex-ok: the quotation marks round it
/** an answer in the asker's own language: names and values, and where each was found (page.html tongue) */
function tongueText(X) {
  const out = [], by = new Map(), says = X.says ?? [], what = X.what?.t ?? X.thing?.t ?? '';
  for (const s of says) by.set(s.key, [...(by.get(s.key) ?? []), s.value]);
  if (X.suppose) out.push([X.thing.t, ...X.suppose.falls.map((f) => `✕ ${f}`), ...X.suppose.may.map((m) => `? ${m}`)].join('\n'));
  else if (by.size) for (const [k, v] of by) out.push(`**${v.join(', ')}**\n${X.thing.t} · ${k}`);
  else if (X.hunted) { const v = (X.hunted.value ?? []).map((x) => x.t).join(', '); if (v) out.push(`**${v}**`); out.push(inMarks(what)); }
  else out.push(`**${what}**\n${X.thing?.t ?? ''}${X.unmet ? ' · ∅' : ''}`);
  const from = [...new Set(says.flatMap((s) => s.cites ?? []))].filter(web).slice(0, 3).map(host);
  from.push(link(X.held ? `Wikipedia${X.held.edited ? ' ' + X.held.edited : ''}` : X.hunted ? `Wikipedia, ${X.hunted.title}` : 'Wikidata', X.url));
  const c = X.checked; if (c && !c.none) from.push(c.by ? `${link(null, c.by.url)}${c.by.says ? ' ✓' : ''} ${inMarks(c.by.quote)}` : `∅ 0/${c.opened}`);
  if (X.hunted?.by) from.push(`${inMarks(X.hunted.by.quote)} ${link(X.hunted.by.title, X.hunted.by.url)}`);
  return out.concat(from.map((f) => `- ${f}`).join('\n')).join('\n\n');
}
function versionsText(V) {
  const name = (l) => { try { return new Intl.DisplayNames(undefined, { type: 'language' }).of(l); } catch { return l; } };
  return `${V.differ ? '≠' : '='} ${V.key} · Wikipedia\n` + V.groups.filter((g) => g.at.length).map((g) => `- ${g.value} (${g.at.map((a) => name(a.lang)).join(', ')}${g.held ? ' · Wikidata' : ''})`).join('\n');
}
/** the thing asked for first, then the sentences that say so and whose they are (page.html short) */
function shortText(S) {
  const out = [];
  if (S.did ? S.headline : !S.goingOn) out.push(S.did || !S.passages ? `**${S.answer}**` : `**${S.thing}**\n${S.answer}`);
  if (S.took) out.push(`I took “${S.took.said}” to mean ${S.took.as}.`);
  if (S.instead) out.push(`I took you to mean ${S.thing}${S.instead.meant ? ` (${S.instead.meant})` : ''}, not ${S.instead.thing}${S.instead.what ? ` (${S.instead.what})` : ''}.`);
  for (const x of S.passages ?? []) {
    const said = x.parts ? x.parts.map((y) => (y.quote ? inMarks(y.t) : y.t)).join('') : x.invented || x.from ? x.t : inMarks(x.t);
    const whose = [...new Map((x.refs ?? [x]).filter((r) => web(r.url)).map((r) => [r.url, r])).values()].map((r) => link(r.title, r.url)).join('; ');
    out.push(x.invented ? `Imagined by me, from what is known:\n${said}${whose ? `\n\nBuilt on ${whose}` : ''}` : `${said}${whose ? `\n\n— ${whose}` : ''}`);
  }
  if (!S.passages && S.from) out.push(`${S.thing}${S.key ? `, ${S.key}` : ''}\n${link(S.from.title, S.from.url)}`);
  return out.join('\n\n');
}
function shelfText(S) {
  if (S.table) return 'From your tables:\n' + JSON.stringify(S.table);
  if ((S.answers || []).length) return 'From your space:\n' + S.answers.map((a) => `- “${a.t}”`).join('\n');
  return 'Nothing in your space answers that.';
}
function foundText(F) {
  if (F.gap) return String(F.gap);
  const out = [`I heard: ${F.heard}.`];
  if (F.none) out.push('Nobody I read answers this.');
  for (const g of F.groups || []) out.push(`**${g.head}**\n` + g.lines.map((x) => `- ${x.t} [${x.ref}]${x.who ? ' ' + x.who : ''}`).join('\n'));
  if ((F.refs || []).length) out.push('**Sources**\n' + F.refs.map((m, i) => `${i + 1}. ${m.author ? m.author + ', ' : ''}${m.title}${m.year ? ' (' + m.year + ')' : ''}`).join('\n'));
  if (F.foot) out.push(F.foot);
  return out.join('\n\n');
}
