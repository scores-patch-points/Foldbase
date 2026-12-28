// view.mjs: the markup of the chat and of its list in the sidebar. The page passes its own helpers (esc, md, ic) so the look is the page's own;
// handlers are named by the page (window functions), so this file holds no state.
import { tree, windowed } from './chats.mjs';

// how many files' cards stand open; the rest are one tap away
export const CARDS = 3;

/** a value that is safe inside `fn('…')` in an HTML attribute: JS-escape quotes/backslashes/newlines, then HTML-escape */
const jsqOf = (esc) => (s) => esc(String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));

/**
 * a quoted reply as short cards, one per file: its name, its words held to a few lines, and a tap to read around them. Only for a reply whose every part is
 * the files' own words (or a gap); anything composed, listed or made up keeps its own form. '' when it does not apply.
 */
export function quoteCards(m, h) {
  const { esc } = h, jsq = jsqOf(esc), acc = m.account;
  if (!acc || acc.mode !== 'tell' || !acc.parts.length || !acc.parts.every((p) => p.standing === 'gap' || ((p.standing === 'excerpt' || p.standing === 'stated') && p.at))) return '';
  const by = new Map();
  for (const p of acc.parts) if (p.at) by.set(p.at, [...(by.get(p.at) || []), p.text]);
  if (!by.size) return '';
  const name = (at) => ((m.sources || []).find((s) => s.addr === at) || {}).title || at;
  // the page may give each source a picture (its site, or its kind of file); a card carries it beside the name
  const head = (at) => '<span class="qhead">' + (h.badge ? h.badge(at) : '') + '<span class="qname">' + esc(name(at)) + '</span></span>';
  const card = ([at, words]) => '<button type="button" class="qcard" onclick="goSrc(\'' + jsq(at) + '\')">' + head(at) + '<span class="qtext">' + esc(words.join(' … ')) + '</span></button>';
  const all = [...by], others = (m.cites || []).filter((at) => !by.has(at));
  const missing = acc.parts.filter((p) => p.standing === 'gap').map((p) => p.missing).filter(Boolean);
  const more = all.length - Math.min(all.length, CARDS) + others.length;
  // what the chat itself said stays on top: the cards under it are places in the files, not its answer
  const said = acc.parts.find((p) => p.standing === 'gap' && p.said);
  return (said ? h.md(said.text) : '') + (missing.length ? '<div class="qgap">Not found: ' + esc(missing.join(', ')) + '. Closest:</div>' : '') + '<div class="qcards">' + all.slice(0, CARDS).map(card).join('') + '</div>' +
    (more ? '<details class="qmore"><summary>' + more + ' more file' + (more === 1 ? '' : 's') + '</summary><div class="qcards">' + all.slice(CARDS).map(card).join('') +
      others.map((at) => '<button type="button" class="qcard" onclick="goSrc(\'' + jsq(at) + '\')">' + head(at) + '</button>').join('') + '</div></details>' : '');
}

export function messageHtml(m, h) {
  const { esc, md, ic } = h, jsq = jsqOf(esc);
  const att = m.att && m.att.length ? '<div class="catts">' + m.att.map((a) => '<span class="chip c-b">' + ic('paperclip') + ' ' + esc(a.name) + '</span>').join('') + '</div>' : '';
  const acc = m.account, mode = acc && acc.mode !== 'tell' ? '<div class="cmode ' + esc(acc.mode) + '">' + (acc.parts[0] && acc.parts[0].standing === 'lie' ? 'A LIE you asked for — not true' : 'INVENTED because you asked') + '</div>' : '';
  const truth = acc && acc.parts[0] && acc.parts[0].truth ? '<details class="cground"><summary>what the files say</summary>' + acc.parts[0].truth.map((t) => '<div class="ck supported">' + esc(t.text) + ' <a class="src" onclick="goSrc(\'' + jsq(t.at) + '\')">↗ source</a></div>').join('') + '</details>' : '';
  const again = m.reworded ? '<div class="creword"><small>Reworded by the model — not verified</small>' + esc(m.reworded.text) + '</div>' : '';
  const cards = m.pending ? '' : quoteCards(m, h);
  const body = m.pending ? '<span class="think">thinking…</span>' : cards || md(m.text);
  // what no source holds is said in the open; everything else about where the reply came from is one quiet line, opened when wanted
  const loose = (m.statements || []).filter((s) => !s.src && m.sources && m.sources.length).map((s) => '<div class="ck partial">⚠ not found in the sources · ' + esc(s.text.length > 160 ? s.text.slice(0, 159) + '…' : s.text) + '</div>').join('');
  const standings = acc && acc.mode === 'tell' && acc.parts.length ? '<div class="dsec"><b>account</b>' + acc.parts.map((p) => '<div class="ck ' + (p.standing === 'stated' || p.standing === 'follows' || p.standing === 'excerpt' ? 'supported' : 'partial') + '"><b>' + esc(p.standing) + '</b> ' + esc(p.text.length > 90 ? p.text.slice(0, 89) + '…' : p.text) + (p.step ? ' · ' + esc(p.step) : '') + '</div>').join('') + (acc.refused && acc.refused.length ? '<div class="ck partial">' + acc.refused.length + ' refused</div>' : '') + '</div>' : '';
  const from = m.sources && m.sources.length ? '<div class="dsec"><b>where this comes from</b>' + m.sources.map((s) => '<div class="ck"><a class="src" onclick="goSrc(\'' + jsq(s.addr) + '\')">' + esc(s.title || s.addr) + '</a> <small>passage ' + esc(s.at) + ' of ' + esc(s.of) + (s.how ? ' · ' + esc(s.how) : '') + '</small></div>').join('') + '</div>' : '';
  const checked = m.checks && m.checks.length ? '<div class="dsec"><b>checked</b>' + m.checks.map((x) => '<div class="ck ' + esc(x.standing) + '">' + (x.standing === 'supported' ? '✓' : x.standing === 'partial' ? '~' : '⚠') + ' ' + esc(x.s) + '</div>').join('') + '</div>' : '';
  const tools = m.tools && m.tools.length ? '<div class="dsec"><b>activity (' + m.tools.length + ')</b>' + m.tools.map((t) => '<div class="ck">' + esc(t) + '</div>').join('') + '</div>' : '';
  const excerpted = acc && acc.parts.some((p) => p.standing === 'excerpt');
  const inside = (excerpted ? '<div class="cexcerpt">Quoted from longer text; open a source to read what is around it.</div>' : '') + standings + from + checked + tools;
  const details = inside ? '<details class="cground cdetails"><summary>' + (excerpted ? 'excerpts · details' : 'details') + '</summary>' + inside + '</details>' : '';
  return '<div class="cmsg ' + (m.role === 'user' ? 'cu' : 'cs') + '"><div class="cbody">' + att + mode + body + truth + again + loose + details + '</div></div>';
}
export function chatHtml({ chat, att = [], showAll = false, h, header }) {
  const { esc, ic } = h;
  const { shown, hidden } = windowed(chat ? chat.msgs : [], showAll);
  const msgs = (hidden ? '<button class="b g" style="align-self:center" onclick="chatShowAll()">Show ' + hidden + ' earlier</button>' : '') + shown.map((m) => messageHtml(m, h)).join('');
  const welcome = '<div class="welcome"><div class="bmark">' + ic('chat-circle-text') + '</div><h2>Ask anything</h2></div>';
  const attrow = att.length ? '<div class="catts">' + att.map((a, i) => '<span class="chip c-b">' + ic('paperclip') + ' ' + esc(a.name) + ' <button class="xd" onclick="detach(' + i + ')">' + ic('x') + '</button></span>').join('') + '</div>' : '';
  const input = '<div class="cinput">' + attrow + '<div class="composer"><button class="cicon" title="Attach" aria-label="Attach" onclick="pickAttach()">' + ic('paperclip') + '</button><textarea id="cq" rows="1" placeholder="Ask anything…" onkeydown="cqKey(event)" oninput="cqGrow(this)"></textarea><button class="cicon csend" id="csend" title="Send" aria-label="Send" disabled onclick="askSend()">' + ic('arrow-right') + '</button></div></div>';
  return '<div class="cchat">' + (header || '') + '<div class="cmsgs" id="cmsgs">' + (chat && chat.msgs.length ? msgs : welcome) + '</div>' + input + '</div>';
}
export function listHtml({ chats, projects, collapsed, activeId, projectDocs, h }) {
  const { esc, ic } = h, jsq = jsqOf(esc);
  const item = (n) => { const c = n.chat; return '<div class="citem' + (c.id === activeId ? ' on' : '') + '" style="padding-left:' + (8 + n.depth * 16) + 'px" onclick="openChat(\'' + jsq(c.id) + '\')">' + (n.hasKids ? '<span class="car" onclick="event.stopPropagation();toggleCollapse(\'' + jsq(c.id) + '\')">' + (n.collapsed ? '▸' : '▾') + '</span>' : '<span class="car"></span>') + esc(c.title || 'New chat') + '</div>' + n.kids.map(item).join(''); };
  const t = tree(chats, projects, collapsed);
  let out = t.loose.map(item).join('');
  for (const p of t.projects) {
    const docs = p.collapsed ? [] : projectDocs(p.project.id);
    out += '<div class="cproj" onclick="toggleCollapse(\'' + jsq(p.project.id) + '\')"><span class="car">' + (p.collapsed ? '▸' : '▾') + '</span>' + ic('folder-open') + ' ' + esc(p.project.name) + '<span style="margin-left:auto;display:flex;gap:2px"><button class="xd" title="Add document" onclick="event.stopPropagation();addDocToProject(\'' + jsq(p.project.id) + '\')">' + ic('plus') + '</button><button class="xd" title="Delete project" onclick="event.stopPropagation();delProject(\'' + jsq(p.project.id) + '\')">' + ic('x') + '</button></span></div>';
    if (!p.collapsed) out += p.chats.map(item).join('') + docs.map((d) => '<div class="citem cdoc" style="padding-left:24px" onclick="U.sel=\'doc:' + jsq(d.id) + '\';render()">' + ic(d.kind === 'note' ? 'note-pencil' : 'file-text') + ' ' + esc(d.title) + '</div>').join('') + (!p.chats.length && !docs.length ? '<div class="cempty">empty</div>' : '');
  }
  return out;
}
