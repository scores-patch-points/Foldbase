// view.mjs: the markup of the chat and of its list in the sidebar. The page passes its own helpers (esc, md, ic) so the look is the page's own;
// handlers are named by the page (window functions), so this file holds no state.
import { tree, windowed } from './chats.mjs';

export function messageHtml(m, h) {
  const { esc, md, ic } = h;
  const att = m.att && m.att.length ? '<div class="catts">' + m.att.map((a) => '<span class="chip c-b">' + ic('paperclip') + ' ' + esc(a.name) + '</span>').join('') + '</div>' : '';
  const acc = m.account, mode = acc && acc.mode !== 'tell' ? '<div class="cmode ' + acc.mode + '">' + (acc.parts[0] && acc.parts[0].standing === 'lie' ? 'A LIE you asked for — not true' : 'INVENTED because you asked') + '</div>' : '';
  const truth = acc && acc.parts[0] && acc.parts[0].truth ? '<details class="cground"><summary>what the files say</summary>' + acc.parts[0].truth.map((t) => '<div class="ck supported">' + esc(t.text) + ' <a class="src" onclick="goSrc(\'' + esc(t.at) + '\')">↗ source</a></div>').join('') + '</details>' : '';
  const again = m.reworded ? '<div class="creword"><small>Reworded by the model — not verified</small>' + esc(m.reworded.text) + '</div>' : '';
  const stands = acc && acc.mode === 'tell' && acc.parts.length ? (acc.parts.some((p) => p.standing === 'excerpt') ? '<div class="cexcerpt">Part of this is cut from a longer sentence; open the source to read the whole of it.</div>' : '') + '<details class="cground"' + (acc.parts.some((p) => p.standing === 'excerpt') ? ' open' : '') + '><summary>account (' + acc.parts.length + (acc.refused && acc.refused.length ? ', ' + acc.refused.length + ' refused' : '') + ')</summary>' + acc.parts.map((p) => '<div class="ck ' + (p.standing === 'stated' || p.standing === 'follows' ? 'supported' : 'partial') + '"><b>' + p.standing + '</b> ' + esc(p.text.length > 120 ? p.text.slice(0, 119) + '…' : p.text) + (p.step ? ' · ' + esc(p.step) : '') + '</div>').join('') + '</details>' : '';
  const body = m.pending ? '<span class="think">thinking…</span>' : md(m.text);
  const checks = m.checks && m.checks.length ? '<details class="cground"><summary>checked</summary>' + m.checks.map((x) => '<div class="ck ' + x.standing + '">' + (x.standing === 'supported' ? '✓' : x.standing === 'partial' ? '~' : '⚠') + ' ' + esc(x.s) + '</div>').join('') + '</details>' : '';
  const src = m.sources && m.sources.length ? '<details class="cground csrc" open><summary>where this comes from (' + m.sources.length + ')</summary>' +
    (m.statements || []).filter((s, _i, all) => !s.src || m.sources.length > 1 || all.length === 0).map((s) => '<div class="ck ' + (s.src ? 'supported' : 'partial') + '">' + (s.src ? '<b>' + s.src + '</b> ' : '⚠ not found in the sources · ') + esc(s.text.length > 160 ? s.text.slice(0, 159) + '…' : s.text) + '</div>').join('') +
    m.sources.map((s) => '<div class="csrcitem"><a class="src" onclick="goSrc(\'' + esc(s.addr) + '\')"><b>' + s.n + '</b> ' + esc(s.title || s.addr) + '</a> <small>' + s.kind + ' · passage ' + s.at + ' of ' + s.of + (s.how ? ' · ' + esc(s.how) : '') + '</small><blockquote>' + esc(s.text) + '</blockquote></div>').join('') + '</details>' : '';
  const tools = m.tools && m.tools.length ? '<details class="cground"><summary>activity (' + m.tools.length + ')</summary>' + m.tools.map((t) => '<div class="ck">' + esc(t) + '</div>').join('') + '</details>' : '';
  return '<div class="cmsg ' + (m.role === 'user' ? 'cu' : 'cs') + '"><div class="cbody">' + att + mode + body + truth + again + src + stands + checks + tools + '</div></div>';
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
  const { esc, ic } = h;
  const item = (n) => { const c = n.chat; return '<div class="citem' + (c.id === activeId ? ' on' : '') + '" style="padding-left:' + (8 + n.depth * 16) + 'px" onclick="openChat(\'' + c.id + '\')">' + (n.hasKids ? '<span class="car" onclick="event.stopPropagation();toggleCollapse(\'' + c.id + '\')">' + (n.collapsed ? '▸' : '▾') + '</span>' : '<span class="car"></span>') + esc(c.title || 'New chat') + '</div>' + n.kids.map(item).join(''); };
  const t = tree(chats, projects, collapsed);
  let out = t.loose.map(item).join('');
  for (const p of t.projects) {
    const docs = p.collapsed ? [] : projectDocs(p.project.id);
    out += '<div class="cproj" onclick="toggleCollapse(\'' + p.project.id + '\')"><span class="car">' + (p.collapsed ? '▸' : '▾') + '</span>' + ic('folder-open') + ' ' + esc(p.project.name) + '<span style="margin-left:auto;display:flex;gap:2px"><button class="xd" title="Add document" onclick="event.stopPropagation();addDocToProject(\'' + p.project.id + '\')">' + ic('plus') + '</button><button class="xd" title="Delete project" onclick="event.stopPropagation();delProject(\'' + p.project.id + '\')">' + ic('x') + '</button></span></div>';
    if (!p.collapsed) out += p.chats.map(item).join('') + docs.map((d) => '<div class="citem cdoc" style="padding-left:24px" onclick="U.sel=\'doc:' + d.id + '\';render()">' + ic(d.kind === 'note' ? 'note-pencil' : 'file-text') + ' ' + esc(d.title) + '</div>').join('') + (!p.chats.length && !docs.length ? '<div class="cempty">empty</div>' : '');
  }
  return out;
}
