/* Foldbase CRM: an app Foldbase comes with (Apps > Foldbase CRM). One press makes a database of five ordinary tables that point at each other, and opens it.
   There is nothing in it that is not a table: its fields, stages and views are changed the way any table's are, and a table added to its database is a tab of it.
   It is known by its database's id, which starts with "crm-". A linked record is "row:<its id>" (tableviews.js), so two people of one name stay two. */
const CRM = (() => {
  const link = (n, to) => [n, 'link', to];
  /** the tables, in the order of the tabs: name, icon, fields [name, type, more], views [name, what it shows, by field name]. The first field is the record's name; the first view is what is shown first. */
  const TABLES = {
    deals: { n: 'Deals', i: 'currency-dollar', f: [['Name', 'text'], link('Company', 'companies'), ['Value', 'currency'], ['Stage', 'single', 'New\nTalking\nOffer sent\nWon\nLost'], link('Person', 'people'), ['Close by', 'date'], ['Next step', 'text'], ['Notes', 'longtext']],
      v: [['Pipeline', { type: 'board', group: 'Stage' }], ['Closing soon', { type: 'list', sort: ['Close by', 'asc'], filters: [['Stage', 'isnt', 'Won'], ['Stage', 'isnt', 'Lost']] }]] },
    people: { n: 'People', i: 'user', f: [['Name', 'text'], link('Company', 'companies'), ['Role', 'text'], ['Email', 'email'], ['Phone', 'phone'], ['Notes', 'longtext']], v: [['By name', { type: 'list', sort: ['Name', 'asc'] }]] },
    companies: { n: 'Companies', i: 'layout', f: [['Name', 'text'], ['Website', 'url'], ['Phone', 'phone'], ['Place', 'text'], ['Notes', 'longtext']], v: [['By name', { type: 'list', sort: ['Name', 'asc'] }]] },
    todo: { n: 'To do', i: 'check-square', f: [['What', 'text'], ['Due', 'date'], ['Done', 'checkbox'], link('Deal', 'deals'), link('Person', 'people')], v: [['Open', { type: 'list', sort: ['Due', 'asc'], filters: [['Done', 'empty', '']] }], ['Calendar', { type: 'calendar' }]] },
    talks: { n: 'Talks', i: 'chat-text', f: [['What', 'text'], ['When', 'date', 'today'], ['How', 'single', 'Call\nEmail\nMeeting\nMessage'], link('Person', 'people'), link('Deal', 'deals'), ['Notes', 'longtext']], v: [['Latest', { type: 'list', sort: ['When', 'desc'] }]] },
  };
  const tableId = (ws, k) => ws + '-' + k, fieldId = (ws, k, n) => tableId(ws, k) + '-' + TABLES[k].f.findIndex((f) => f[0] === n);
  /** the log entries that make one: [op, body]. The database's id comes last, so that a launch cut short is not taken for a CRM */
  function entries(ws) {
    const out = [];
    for (const [k, t] of Object.entries(TABLES)) {
      const tb = tableId(ws, k), f = (n) => fieldId(ws, k, n); out.push(['tb+', { id: tb, ws, name: t.n }]);
      for (const [n, ty, x] of t.f) out.push(['fld+', { tb, id: f(n), n, t: ty, ...(ty === 'link' ? { to: tableId(ws, x) } : x ? { x } : {}) }]);
      t.v.forEach(([name, s], i) => out.push(['view+', { id: tb + '-view-' + i, tb, json: JSON.stringify({ name, type: s.type, filters: (s.filters || []).map(([n, op, v]) => ({ f: f(n), op, v })), sort: s.sort ? { f: f(s.sort[0]), dir: s.sort[1] } : null, group: s.group ? f(s.group) : '', date: '' }) }]));
    }
    return [...out, ['ws+', { id: ws, name: 'Foldbase CRM' }]];
  }
  /** what the first page says. */
  function sums(ws, tables, today) {
    const of = (k) => tables.find((t) => t.id === tableId(ws, k)), at = (k, n) => fieldId(ws, k, n), deals = of('deals'), todo = of('todo');
    const stage = deals && deals.f.find((f) => f.id === at('deals', 'Stage')), names = stage ? TV.choices(stage) : [], value = (r) => Number(r.v[at('deals', 'Value')]) || 0;
    const stages = names.map((n) => { const l = deals.r.filter((r) => r.v[stage.id] === n); return { name: n, count: l.length, value: l.reduce((a, r) => a + value(r), 0) }; });
    const open = todo ? todo.r.filter((r) => r.v[at('todo', 'Done')] !== true) : [], due = (r) => String(r.v[at('todo', 'Due')] || '');
    return { stages, due: open.filter((r) => due(r) && due(r) <= today).sort((a, b) => (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0)), later: open.filter((r) => !due(r) || due(r) > today).length };
  }
  /** an address book as rows: [op, body] for the companies not there yet and the people not there yet. Somebody with an email or a phone already in the table is left alone */
  function bring(ws, tables, contacts, id) {
    const P = tables.find((t) => t.id === tableId(ws, 'people')), C = tables.find((t) => t.id === tableId(ws, 'companies')); if (!P) return [];
    const p = (n) => fieldId(ws, 'people', n), key = (x) => String(x || '').trim().toLowerCase(), list = (l) => (Array.isArray(l) ? l : []).filter((x) => typeof x === 'string' && x);
    const name = fieldId(ws, 'companies', 'Name'), firms = new Map((C ? C.r : []).map((r) => [key(r.v[name]), r.id])), newFirms = [], people = [];
    const has = new Set(P.r.flatMap((r) => [key(r.v[p('Email')]), key(r.v[p('Phone')])]).filter(Boolean));
    for (const c of contacts) {
      const e = list(c.emails), t = list(c.phones), called = String(c.name || e[0] || t[0] || '').trim(); if (!called || [...e, ...t].some((x) => has.has(key(x)))) continue;
      for (const x of [...e, ...t]) has.add(key(x));
      const org = String(c.org || '').trim(); let firm = org && firms.get(key(org));
      if (org && !firm && C) { firm = id(); firms.set(key(org), firm); newFirms.push({ id: firm, v: { [name]: org } }); }
      people.push({ id: id(), v: { [p('Name')]: called, ...(firm ? { [p('Company')]: 'row:' + firm } : {}), ...(e[0] ? { [p('Email')]: e[0] } : {}), ...(t[0] ? { [p('Phone')]: t[0] } : {}) } });
    }
    const cut = (tb, rows) => { const out = []; for (let i = 0; i < rows.length; i += 200) out.push(['rows+', { tb, rows: rows.slice(i, i + 200) }]); return out; };
    return [...(C ? cut(C.id, newFirms) : []), ...cut(P.id, people)];
  }
  return { TABLES, tableId, fieldId, entries, sums, bring };
})();

/* ================= the page ================= */
const crmWs = () => (D.ws || []).find((w) => String(w.id).startsWith('crm-')) || null;
let CRM_MAKING = false;
/** the app's icon: the one there is, or a new one. */
async function openCrm() {
  const there = crmWs(); if (there) { U.ws = there.id; return goSection('crm'); }
  if (ENGINE.mirror) return mirrorNote();
  if (CRM_MAKING) return; CRM_MAKING = true;
  try {
    for (const [op, body] of CRM.entries(uid('crm-'))) { const e = await appendQ(op, body); if (!e || e.id === null) return; }
  } finally { CRM_MAKING = false; D = fold(); }
  U.ws = crmWs().id; goSection('crm');
}
/** the row of tabs over each of its tables, and over its first page */
function crmTabs(ws) {
  const tab = (on, icon, name, go) => '<button type="button" class="crmtab' + (on ? ' on' : '') + '"' + (on ? ' aria-current="page"' : '') + ' onclick="' + go + '">' + ic(icon) + '<span>' + esc(name) + '</span></button>';
  const icon = (t) => (Object.entries(CRM.TABLES).find(([k]) => t.id === CRM.tableId(ws.id, k)) || [0, { i: 'table' }])[1].i;
  return '<nav class="crmtabs" aria-label="' + esc(ws.name) + '">' + tab(U.sel === 'crm', 'house', 'Today', 'U.ws=\'' + ws.id + '\';goSection(\'crm\')') + wsTables(ws.id).map((t) => tab(U.sel === t.id, icon(t), t.name, 'goTb(\'' + t.id + '\')')).join('') + '</nav>';
}
/** a table of it that this device has not looked at yet opens on its first saved view */
function crmFirst(t) { if (tvStore()[t.id]) return; const v = tvSaved(t.id)[0]; if (v) tvSet(t.id, { ...v.spec, saved: v.id }); }
async function crmAdd(k) { const id = CRM.tableId(U.ws, k); if (!TB(id)) return; crmFirst(TB(id)); goTb(id); await tvNew(id); }
async function crmBring() {
  const made = CRM.bring(U.ws, D.tb, PIM().contacts, () => uid('r')); let n = 0;
  for (const [op, body] of made) { const e = await appendQ(op, body); if (!e || e.id === null) break; if (body.tb === CRM.tableId(U.ws, 'people')) n += body.rows.length; }
  D = fold(); render(); snack(n ? n + ' added' : 'Everybody is here already');
}
function vCrm() {
  const ws = D.ws.find((w) => w.id === U.ws && String(w.id).startsWith('crm-')) || crmWs(); if (!ws) return vApps();
  U.ws = ws.id;
  const S = CRM.sums(ws.id, D.tb, tvToday()), ro = ENGINE.mirror, todo = TB(CRM.tableId(ws.id, 'todo')), deals = TB(CRM.tableId(ws.id, 'deals')), people = TB(CRM.tableId(ws.id, 'people'));
  const money = (n) => '$' + n.toLocaleString(), most = Math.max(1, ...S.stages.map((s) => s.count)), f = (n) => CRM.fieldId(ws.id, 'todo', n);
  const row = (r) => '<div class="crmdo">' + (ro ? '' : '<label class="crmtick"><input type="checkbox" aria-label="Done" onchange="act(\'cell=\',{tb:\'' + todo.id + '\',rid:\'' + esc(r.id) + '\',fid:\'' + f('Done') + '\',v:true})"></label>')
    + '<button type="button" class="crmopen" onclick="recordSheet(\'' + todo.id + '\',\'' + esc(r.id) + '\')"><b>' + esc(r.v[f('What')] || 'Untitled') + '</b><small' + (r.v[f('Due')] < tvToday() ? ' class="crmlate"' : '') + '>' + esc(r.v[f('Due')] === tvToday() ? 'Today' : tvDayWords(String(r.v[f('Due')]))) + '</small></button></div>';
  const add = (k, label) => '<button type="button" class="b" onclick="crmAdd(\'' + k + '\')">' + ic('plus') + ' ' + label + '</button>';
  let h = '<h1>' + esc(ws.name) + '</h1>' + crmTabs(ws) + '<div id="crmui">';
  if (!ro) h += '<div class="crmacts">' + (deals ? add('deals', 'Deal') : '') + (people ? add('people', 'Person') : '') + (todo ? add('todo', 'To do') : '') + (people && PIM().contacts.length ? '<button type="button" class="b" onclick="crmBring()">' + ic('download-simple') + ' Bring in contacts</button>' : '') + '</div>';
  if (todo) h += '<h2>To do</h2>' + (S.due.map(row).join('') || '<p class="note">Nothing due.</p>') + (S.later ? '<p class="note">' + S.later + ' later</p>' : '');
  if (deals) h += '<h2>Deals</h2>' + S.stages.map((s) => '<button type="button" class="crmstage" onclick="goTb(\'' + deals.id + '\')"><span>' + esc(s.name) + '</span><i aria-hidden="true"><i style="width:' + Math.round(s.count / most * 100) + '%"></i></i><span>' + s.count + '</span><span>' + money(s.value) + '</span></button>').join('');
  return h + '</div>';
}
