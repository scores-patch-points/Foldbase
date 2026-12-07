// the guided setup page: two copy buttons. Connecting and testing happen in Foldbase (My cloud).
const $ = (id) => document.getElementById(id);
const say = (t) => { $('say').textContent = t; };
for (const [button, box, file, done] of [['copy', 'code', 'gas/foldbase.gs', 'Copied. Now open a new Google script and paste.'], ['copy2', 'manifest', 'gas/appsscript.json', 'Copied. Paste it over appsscript.json.']]) {
  const text = await (await fetch(file, { cache: 'no-store' })).text();
  $(box).value = text;
  $(button).onclick = async () => {
    try { await navigator.clipboard.writeText(text); say(done); } catch { $(box).parentElement.open = true; $(box).select(); say('Select all of the text and copy it.'); }
  };
}
