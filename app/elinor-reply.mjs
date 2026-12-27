// elinor-reply.mjs: her door's lines as the text one reply shows. Used where her door is a program on this computer (elinor-chat.mjs) and where it runs in this browser (native/client.mjs).
/** what her door streams back, one JSON object a line, as the text one reply shows. The kinds are those of her own page (page.html). */
export function replyOf(lines) {
  const out = []; let tale = '';
  for (const r of lines) {
    if (r.reading || 'looking' in r || r.begin) continue;
    if (r.found) out.push(foundText(r.found));
    else if (r.shelf) out.push(shelfText(r.shelf));
    else if (r.offer) continue;   // shown as a button, with the words that would be sent
    else if (r.answer && r.answer.text) out.push(`${r.answer.text}\n\nFrom: ${r.answer.from}`);
    else if (r.error) out.push('I could not finish that. Ask again.');
    else if (r.answer || r.note) out.push(String((r.answer && r.answer.gap) ?? r.note ?? ''));
    else if (r.gap) out.push(`I stopped: ${r.gap}`);
    else if (r.text) tale += (tale ? (r.para ? '\n\n' : ' ') : '') + r.text;
  }
  if (tale) out.unshift(tale);
  return out.join('\n\n').trim();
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
