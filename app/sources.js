// sources.js: finding things to add to Files from open catalogs, the way a notebook app offers textbooks, books and articles as sources. Each catalog is a
// small provider: a search that returns cards, and for each card the address of the file to bring in. They are open-licensed or public-domain catalogs
// that a page may read directly; what is searched for is sent to that catalog, so nothing here runs while "Use no outside services" is on.
'use strict';

const dedupeBy = (list, key) => { const seen = new Set(); return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
const PROVIDERS = {
  textbooks: {
    name: 'Textbooks', icon: 'book-open-text', by: 'Open Textbook Library', hint: 'Free, openly licensed college textbooks',
    async search(q, page) {
      const r = await fetch('https://open.umn.edu/opentextbooks/textbooks.json?' + new URLSearchParams({ q: q || '', page: page || 1 }), { signal: AbortSignal.timeout(25000), credentials: 'omit' });
      if (!r.ok) throw new Error('The catalog answered ' + r.status);
      const j = await r.json();
      return { more: !!(j.links && j.links.next), items: j.data.map((b) => {
        const fs = (b.formats || []).filter((f) => f.url), pick = fs.find((f) => /\.(pdf|epub)(\?|$)/i.test(f.url)) || fs.find((f) => f.type === 'PDF') || fs.find((f) => f.type === 'Online') || fs[0];   // regex-ok: a file address
        return { id: 'otl' + b.id, title: b.title, by: (b.contributors || []).map((c) => [c.first_name, c.last_name].filter(Boolean).join(' ')).filter(Boolean).slice(0, 3).join(', '), meta: [b.copyright_year, (b.publishers && b.publishers[0] && b.publishers[0].name) || '', b.license].filter(Boolean).join(' · '), tags: (b.subjects || []).slice(0, 2).map((s) => s.name), blurb: String(b.description || '').slice(0, 220), url: pick && pick.url, how: pick ? pick.type : '', page: b.url };
      }).filter((x) => x.url) };
    },
  },
  books: {
    name: 'Books', icon: 'book-open', by: 'Open Library and the Internet Archive', hint: 'Public-domain books you can keep',
    async search(q, page) {
      const r = await fetch('https://openlibrary.org/search.json?' + new URLSearchParams({ q: q || 'subject:literature', public_scan_b: 'true', has_fulltext: 'true', limit: 20, page: page || 1, fields: 'key,title,author_name,first_publish_year,cover_i,ia,publisher' }), { signal: AbortSignal.timeout(25000), credentials: 'omit' });
      if (!r.ok) throw new Error('The catalog answered ' + r.status);
      const j = await r.json();
      return { more: (page || 1) * 20 < j.numFound, items: dedupeBy(j.docs.filter((d) => d.ia && d.ia.length), (d) => d.key).map((d) => ({ id: 'ol' + d.key, title: d.title, by: (d.author_name || []).slice(0, 3).join(', '), meta: [d.first_publish_year, (d.publisher || [])[0]].filter(Boolean).join(' · '), cover: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '', tags: ['Public domain'], url: 'https://archive.org/download/' + d.ia[0] + '/' + d.ia[0] + '.pdf', how: 'PDF', page: 'https://openlibrary.org' + d.key })) };
    },
  },
  articles: {
    name: 'Wikipedia', icon: 'globe', by: 'Wikipedia', hint: 'Articles, saved as pages you can read offline',
    async search(q, page) {
      if (!q) return { more: false, items: [], prompt: 'Type what you want an article about.' };
      const r = await fetch('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', list: 'search', srsearch: q, srlimit: 20, sroffset: ((page || 1) - 1) * 20, format: 'json', origin: '*' }), { signal: AbortSignal.timeout(25000), credentials: 'omit' });
      if (!r.ok) throw new Error('Wikipedia answered ' + r.status);
      const j = await r.json();
      return { more: !!j.continue, items: (j.query.search || []).map((s) => ({ id: 'wp' + s.pageid, title: s.title, by: '', meta: 'Wikipedia', blurb: String(s.snippet || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 200), url: 'https://en.wikipedia.org/api/rest_v1/page/html/' + encodeURIComponent(s.title.split(' ').join('_')), how: 'Article', page: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(s.title.split(' ').join('_')), name: s.title.replace(/[\\/:*?"<>|]/g, ' ') + '.html' })) };   // regex-ok: markup in a search snippet, and a file name
    },
  },
};

let FIND = null;   // { kind, q, page, items, picked: Map, more, busy, err }
function findSources(kind) {
  if (ENGINE.mirror) return;
  if (guard('private')) { const l = document.getElementById('addlist'); if (l) addRow(PROVIDERS[kind].name, 'globe').set('Off while "Use no outside services" is on', true); return; }
  FIND = { kind, q: '', page: 1, items: [], picked: new Map(), more: false, busy: false, err: '' };
  const cur = PROVIDERS[kind];
  document.getElementById('sheet').innerHTML = '<div class="addm findm" id="findm"><div class="addh"><button class="b g" aria-label="Back" onclick="addToFiles()">' + ic('arrow-left') + '</button><h2>' + ic(cur.icon) + ' ' + esc(cur.name) + '</h2><button class="b g" aria-label="Close" onclick="closeM()">' + ic('x') + '</button></div>' +
    '<div class="addin">' + ic('magnifying-glass') + '<input id="findq" type="text" autocomplete="off" placeholder="Search ' + esc(cur.name.toLowerCase()) + '" aria-label="Search" onkeydown="if(event.key===\'Enter\'){event.preventDefault();runFind(true)}"><button class="go" aria-label="Search" onclick="runFind(true)">' + ic('arrow-right') + '</button></div>' +
    '<div class="addchips">' + Object.entries(PROVIDERS).map(([k, p]) => '<button class="chipx' + (k === kind ? ' on' : '') + '" onclick="findSources(\'' + k + '\')">' + ic(p.icon) + p.name + '</button>').join('') + '</div>' +
    '<p class="note findnote">' + esc(cur.hint) + '. From ' + esc(cur.by) + '; what you search for is sent to them.</p>' +
    '<div id="findres" class="findres"></div><div class="findbar"><span id="findcount">Nothing selected</span><button class="b p" id="findadd" disabled onclick="addPicked()">Add to Files</button></div></div>';
  const m = document.getElementById('modal'); m.classList.add('on'); m.classList.toggle('bottom', matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches);
  runFind(true); focusId('findq');
}
async function runFind(fresh) {
  const F = FIND; if (!F) return; const q = document.getElementById('findq').value.trim(), seq = (F.seq = (F.seq || 0) + 1);   // a newer search replaces one still on its way
  if (fresh) { F.q = q; F.page = 1; F.items = []; } else { if (F.busy) return; F.page++; }
  F.busy = true; paintFind('Searching…');
  try { const r = await PROVIDERS[F.kind].search(F.q, F.page); if (FIND !== F || F.seq !== seq) return; F.items = F.items.concat(r.items); F.more = r.more; F.err = r.items.length || F.items.length ? '' : (r.prompt || 'Nothing found. Try other words.'); }
  catch (e) { if (FIND !== F || F.seq !== seq) return; F.err = 'Could not reach the catalog: ' + (e && e.message || e); }
  F.busy = false; paintFind();
}
function paintFind(msg) {
  const F = FIND, box = document.getElementById('findres'); if (!F || !box) return;
  const tile = (it) => { const on = F.picked.has(it.id); return '<button class="bk' + (on ? ' on' : '') + '" onclick="pickFind(\'' + esc(it.id) + '\')" aria-pressed="' + on + '"><span class="bkc" style="' + (it.cover ? '' : 'background:' + tint(it.title)) + '">' + (it.cover ? '<img src="' + esc(it.cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<b>' + esc(it.title.slice(0, 44)) + '</b>') + '<i class="tick">' + ic('check') + '</i></span><span class="bkt">' + esc(it.title) + '</span>' + (it.by ? '<span class="bks">' + esc(it.by) + '</span>' : '') + '<span class="bks">' + esc(it.meta || '') + '</span></button>'; };
  box.innerHTML = (F.items.length ? '<div class="bkgrid">' + F.items.map(tile).join('') + '</div>' : '') + (msg ? '<p class="note">' + esc(msg) + '</p>' : F.err ? '<p class="note">' + esc(F.err) + '</p>' : '') + (F.more && !F.busy ? '<button class="b" style="margin:8px auto;display:block" onclick="runFind(false)">Show more</button>' : '');
  const n = F.picked.size; document.getElementById('findcount').textContent = n ? n + ' selected' : 'Nothing selected'; const a = document.getElementById('findadd'); a.disabled = !n; a.textContent = n ? 'Add ' + n + ' to Files' : 'Add to Files';
}
const tint = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return 'hsl(' + h + ',32%,26%)'; };
function pickFind(id) { const F = FIND, it = F.items.find((x) => x.id === id); if (!it) return; if (F.picked.has(id)) F.picked.delete(id); else F.picked.set(id, it); paintFind(); }
async function addPicked() {
  const F = FIND, picks = [...F.picked.values()]; if (!picks.length) return;
  const where = await askWhere(picks.length === 1 ? picks[0].title : picks.length + ' items'); if (!where) return;
  addToFiles();   // back to the Add window, where each one's progress is shown
  for (const it of picks) { const row = addRow(it.title, 'book-open'); await fetchLink(it.url, row, it.name, where.nodes); }
  D = fold(); refreshFilesBehind();
}
