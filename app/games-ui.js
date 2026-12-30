/* Games: a section of the desktop app. Each is fetched when it is first played (games.mjs) */
let GAMES_M = null; const GAMES_HERE = new Map(); let GAME_ON = null;
import('./games.mjs').then(async (m) => { GAMES_M = m; for (const g of m.GAMES) GAMES_HERE.set(g.id, await m.kept(g).catch(() => false)); if (typeof U !== 'undefined' && U.sel === 'games') render(); }).catch((e) => console.warn('games:', (e && e.message) || e));
function vGames() {
  if (!GAMES_M) return '<h1>Games</h1><div class="note">Opening\u2026</div>';
  return '<h1>Games</h1><div class="card rowcard" id="games">' + GAMES_M.GAMES.map((g) => { const here = GAMES_HERE.get(g.id);
    return '<div class="mrow">' + ic('game-controller') + '<span><b>' + esc(g.name) + '</b><div class="note">' + esc(g.what + ' \u00b7 ' + (here ? 'on this computer' : 'downloads ' + Math.round(GAMES_M.sizeOf(g) / 1e6) + ' MB from GitHub')) + '</div><div class="note">' + esc(g.by + ' \u00b7 ' + g.licence) + ' \u00b7 <a href="' + esc(g.from) + '" target="_blank" rel="noopener noreferrer">Source</a></div></span>' + (here ? '<button class="b g" type="button" onclick="gameRemove(\'' + g.id + '\')">Remove</button>' : '') + '<button class="b p" type="button" onclick="gamePlay(\'' + g.id + '\')">Play</button></div>'; }).join('') + '</div><div class="note u-mt8">A game cannot reach the internet or your Foldbase.</div>';
}
const gameOf = (id) => GAMES_M.GAMES.find((g) => g.id === id);
async function gameRemove(id) { await GAMES_M.remove(gameOf(id)); GAMES_HERE.set(id, false); render(); }
function gameClose() { const g = GAME_ON; GAME_ON = null; if (!g) return; g.stop.abort(); if (g.end) g.end(); g.box.remove(); if (U.sel === 'games') render(); }
async function gamePlay(id) {
  if (GAME_ON) return; const g = gameOf(id), box = document.createElement('div'), stop = new AbortController(), me = GAME_ON = { box, stop, end: null };
  box.id = 'gamebox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', g.name);
  box.innerHTML = '<header><b>' + esc(g.name) + '</b><span class="note" role="status"></span><button class="b" type="button">Close</button></header><main></main>'; document.body.append(box);
  const says = box.querySelector('[role=status]'), say = (t) => { says.textContent = t; }; box.querySelector('button').onclick = gameClose;
  try {
    const files = await GAMES_M.load(g, { signal: stop.signal, progress: (p) => say((GAMES_HERE.get(id) ? 'Opening ' : 'Downloading ') + Math.round(p * 100) + '%') }); if (GAME_ON !== me) return;
    GAMES_HERE.set(id, true); say('Starting\u2026'); const f = document.createElement('iframe'); f.title = g.name;
    me.end = GAMES_M.play(f, g, files, { part: (p) => { say(p < 1 ? 'Starting ' + Math.round(p * 100) + '%' : 'Esc frees the mouse'); if (p === 1) f.focus(); }, failed: (t) => say('It stopped: ' + t) });
    box.querySelector('main').append(f);
  } catch (e) { if (GAME_ON === me) say((e && e.message) || 'It could not be opened.'); }
}
