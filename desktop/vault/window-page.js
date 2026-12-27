// The vault window's screens. Few words; each has one thing to do.
const $ = (id) => document.getElementById(id), secret = (label, id) => ({ label, id, type: 'password' });
let now = {}, busy = false;
const NEXT = {
  move: { text: 'Your Foldbase is not in it yet.', go: 'Move it in', act: () => vault.do('move'), wait: 'Copying and comparing…' },
  restart: { text: 'Foldbase opens from it next time.', go: 'Open Foldbase', act: () => vault.do('restart') },
  remove: { text: 'The old copy is still on this Mac.', go: 'Remove it…', act: () => ({ screen: 'sure' }) },
};
const screens = {
  new: () => ({ title: 'Choose a vault passphrase', text: 'At least 10 characters. It is not your Foldbase password.', fields: [secret('Vault passphrase', 'a'), secret('Again', 'b')], go: 'Next', act: (v) => (v.a === v.b ? vault.do('begin', v.a) : { error: 'They are not the same.' }) }),
  key: (s) => ({ title: 'Vault recovery key', text: 'Write this down. It is shown once. It opens only this vault.', code: s.key, go: 'I wrote it down', act: () => ({ screen: 'back' }) }),
  back: () => ({ title: 'Type it back', fields: [{ label: 'Vault recovery key', id: 'a', type: 'text' }], go: 'Next', act: (v) => vault.do('typed', v.a), wait: 'Touch the sensor when asked.' }),
  again: () => ({ ...screens.back(), wrong: 'Not the same. Check it.' }),
  finish: () => ({ title: 'Touch ID', text: 'Touch opens your data from now on.', go: 'Continue', act: () => vault.do('finish'), other: 'Use only my passphrase', otherAct: () => vault.do('skip') }),
  done: (s) => ({ title: 'Ready', text: s.chip ? 'It locks when you leave.' : 'You will type your passphrase each time.', go: 'Next', act: () => vault.do('look') }),
  locked: (s) => ({ title: 'Locked', fields: s.pass ? [secret('Vault passphrase', 'a')] : [], go: 'Unlock', act: (v) => vault.do('unlock', v.a), other: 'Use vault recovery key', otherAct: () => ({ screen: 'recover' }) }),
  recover: () => ({ title: 'Vault recovery key', fields: [{ label: 'Vault recovery key', id: 'k', type: 'text' }, secret('New passphrase', 'a'), secret('Again', 'b')], go: 'Open', act: (v) => (v.a === v.b ? vault.do('recover', { key: v.k, passphrase: v.a }) : { error: 'They are not the same.' }), other: 'Back', otherAct: () => vault.do('look') }),
  open: (s) => ({ title: 'Open', ...(s.next ? { ...NEXT[s.next], other: 'Lock now', otherAct: () => vault.do('lock') } : { go: 'Lock now', act: () => vault.do('lock') }) }),
  moved: () => ({ title: 'Moved', text: 'Every piece was compared. The old copy is still here.', go: 'Open Foldbase', act: () => vault.do('restart') }),
  sure: () => ({ title: 'Remove the old copy?', text: 'Time Machine, snapshots and the disk itself may still hold it.', go: 'Remove', act: () => vault.do('removeOld'), other: 'Keep it', otherAct: () => vault.do('look') }),
  removed: () => ({ title: 'Removed', go: 'Close', act: () => { window.close(); return now; } }),
  wait: () => ({ title: 'Opening…', go: 'Wait', act: () => now }),
};
function show(s) {
  if (s.error) { $('wrong').textContent = s.error; if (s.code === 'cancelled' && now.screen !== 'locked') show({ screen: 'finish' }); return; }
  now = s; const d = (screens[s.screen] || screens.locked)(s);
  $('title').textContent = d.title; $('text').textContent = d.text || ''; $('wrong').textContent = d.wrong || ''; $('go').textContent = d.go; $('other').textContent = d.other || ''; $('other').hidden = !d.other;
  $('fields').replaceChildren(...(d.code ? [Object.assign(document.createElement('code'), { textContent: d.code })] : []), ...(d.fields || []).map((f) => Object.assign(document.createElement('input'), { id: f.id, type: f.type, placeholder: f.label, ariaLabel: f.label, autocomplete: 'off', spellcheck: false })));
  const first = $('fields').querySelector('input'); (first || $('title')).focus();
  const run = async (f) => { if (busy) return; busy = true; $('go').disabled = true; $('wrong').textContent = ''; if (d.wait) $('text').textContent = d.wait; try { show(await f(Object.fromEntries([...$('fields').querySelectorAll('input')].map((i) => [i.id, i.value])))); } catch { $('wrong').textContent = 'That did not work.'; } finally { busy = false; $('go').disabled = false; } };
  $('f').onsubmit = (e) => { e.preventDefault(); run(d.act); }; $('other').onclick = () => run(d.otherAct);
}
const look = async () => show(await vault.do('look'));
vault.changed((s) => { if (!busy && s === 'locked' && now.screen === 'open') look(); });
look();
