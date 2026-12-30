// live-gate-ui.js: the question asked before something goes public with a personal detail in it. One tick for each thing that fired; the button stays off until all are ticked.
// What fires and what counts as allowed is decided in live-gate.mjs, which the publishing code calls itself: this only asks.
'use strict';
/** what the gate reads with: the names in the person's own contacts, and the reader on this computer (the desktop app's), if it is there. Nothing is sent anywhere */
function liveReader() {
  let people = []; try { people = PIM().contacts.map((c) => c.name); } catch (e) { /* none */ }
  const p = window.foldbaseHost && window.foldbaseHost.places; if (!p || !p.judge) return { judge: null, people };
  return { people, judge: async (texts) => { const r = await p.judge(texts); if (r && r.error) throw new Error(r.error); return r && r.spans ? r.spans : null; } };
}
/** -> did the person allow everything in `error.findings`? */
function liveAsk(error) {
  return new Promise((done) => {
    const row = (f, i) => '<label class="mrow"><input type="checkbox" data-live="' + i + '" onchange="liveTicks()"><span class="u-grow"><b>' + esc(f.value) + '</b><div class="note">' + esc(f.name) + (f.times > 1 ? ', ' + f.times + ' times' : '') + (f.near ? ': ' + esc(f.near) : '') + '</div></span></label>';
    openSheet('<div id="livegate"><div class="fh u-mb10"><h2>' + (String(error.scope).startsWith('locked:') ? 'Share these?' : 'Make these public?') + '</h2></div><div class="note u-mb8">Tick each one you allow. Illness, secrets told in words and pictures are not checked.</div>' + error.findings.map(row).join('')
      + '<div class="su-acts u-mt8"><button class="b" onclick="closeM()">Cancel</button><button class="b p" id="livego" disabled onclick="liveGo()">Allow</button></div></div>');
    let yes = false; window.KEEP_CLOSE = () => done(yes);
    window.liveGo = () => { if (!liveTicks()) return; yes = true; closeM(); };
  });
}
function liveTicks() {
  const all = [...document.querySelectorAll('#livegate [data-live]')], ok = all.length > 0 && all.every((x) => x.checked), b = document.getElementById('livego');
  if (b) b.disabled = !ok; return ok;
}
/** run something that publishes; when the gate stops it, ask, remember what was allowed, and run it again. -> its answer, or null when the person said no */
async function liveRun(run, state, save) {
  for (;;) try { return await run(liveReader()); } catch (e) {
    if (!e || e.code !== 'gate') throw e;
    if (!await liveAsk(e)) return null;
    await (await import('./live-gate.mjs')).allow(state, e.scope, e.findings); await save(state);
  }
}
