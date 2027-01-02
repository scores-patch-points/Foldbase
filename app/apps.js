/* Apps: every app in one place. A native app is one Foldbase comes with; it is one kind of app, and the list says the kind of each, so that another kind can stand beside it. */
/** [{ id, icon, name, kind }], without what this device chose not to show (Settings > Appearance) */
const nativeApps = () => [...SECTIONS.filter(([k]) => k !== 'apps' && shows(k)), ['auto', 'git-branch', 'Automations'], ['crm', 'users-three', 'Foldbase CRM'], ['portals', 'user', 'Portals'], ['build', 'shapes', 'App builder'], ['terminal', 'code', 'Terminal'], ['sql', 'code', 'SQL']].map(([id, icon, name]) => ({ id, icon, name, kind: 'native' }));
const isNativeApp = (id) => nativeApps().some((a) => a.id === id);
function openApp(id) { if (id === 'browser') return openBrowser(); if (id === 'terminal') return openTerminals(); if (id === 'crm') return openCrm(); if (id === 'mail') U.mid = null; goSection(id); }
function vApps() {
  return '<h1>Apps</h1><div class="appgrid">' + nativeApps().map((a) => '<button type="button" class="appicon" data-app="' + a.id + '" data-kind="' + a.kind + '" onclick="openApp(\'' + a.id + '\')"><i aria-hidden="true">' + ic(a.icon) + '</i><span>' + a.name + '</span></button>').join('')
    + appsRun().map((a) => '<button type="button" class="appicon" data-kind="run" data-repo="' + esc(a.repo) + '" data-name="' + esc(a.name) + '" onclick="appAgain(this.dataset.repo,this.dataset.name)"><i aria-hidden="true">' + esc(a.name.slice(0, 1)) + '</i><span>' + esc(a.name) + '</span></button>').join('')
    + '</div>' + appStores();
}
/** the stores more apps come from: their own group inside Apps */
function appStores() {
  return STM ? '<h2 class="apphead">App stores</h2><div class="appgrid">' + STM.STORES.map((s) => '<button type="button" class="appicon" data-store="' + s.id + '" onclick="storePick(\'' + s.id + '\');goSection(\'stores\')"><i aria-hidden="true">' + ic(s.icon) + '</i><span>' + s.name + '</span></button>').join('') + '</div>' : '';
}
/* the folder of them in the menu at the side: open until it is shut, on each device */
const appsShut = () => { try { return localStorage.getItem('eodb-apps') === 'shut'; } catch (e) { return false; } };
function toggleApps() { try { localStorage.setItem('eodb-apps', appsShut() ? 'open' : 'shut'); } catch (e) { /* as it was */ } side(); }
function appsFolder(rows, nav, here) {
  const shut = appsShut(), kids = [...rows.filter(([k]) => k !== 'apps'), ['stores', 'download-simple', 'App stores']];
  return '<div class="it ni db' + (here === 'apps' || (shut && kids.some(([k]) => k === here)) ? ' on' : '') + (shut ? ' shut' : '') + '" onclick="goSection(\'apps\')"><span class="car" role="button" tabindex="0" aria-label="' + (shut ? 'Show' : 'Hide') + ' apps" aria-expanded="' + !shut + '" onclick="event.stopPropagation();toggleApps()">' + ic('caret-down') + '</span>' + ic('squares-four') + '<span class="lb">Apps</span></div>'
    + (shut ? '' : '<div class="nkids">' + kids.map(([k, i, n]) => nav(here === k, "goSection('" + k + "')", i, n, '')).join('') + '</div>');
}
