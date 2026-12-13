// Folders and placements are folds over the log: a retracted move is as if it never happened, so Undo of a drop onto another icon (or of a move to a folder)
// brings the item back out, and removing the folder itself lets what is inside back to the top. drive.js runs here against a stand-in log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const code = fs.readFileSync(app + '/drive.js', 'utf8');
const page = fs.readFileSync(app + '/index.html', 'utf8');

function world() {
  const cx = {
    LOG: [],
    U: { sel: 'home', fold: {}, ws: 'w1' },
    ENGINE: { mirror: false },
    window: {},
    addEventListener: () => {},
    console,
  };
  vm.createContext(cx); vm.runInContext(code + '\n;globalThis.DRV = DRV;', cx);
  return cx;
}
const at = (d, ref) => d.place.get('home|' + ref) || '';

test('dropping one icon onto another gathers both, and Undo brings both back out', () => {
  const cx = world();
  cx.LOG.push({ id: 'e1', op: 'folder+', body: { id: 'f1', sec: 'home', name: 'Folder', parent: null } });
  cx.LOG.push({ id: 'e2', op: 'in=', body: { ref: 'home:k1', sec: 'home', folder: 'f1' } });
  cx.LOG.push({ id: 'e3', op: 'in=', body: { ref: 'home:k2', sec: 'home', folder: 'f1' } });
  assert.equal(at(cx.DRV(), 'home:k1'), 'f1', 'dropped in: it sits in the new folder');
  assert.equal(cx.DRV().folders.length, 1);
  // Undo, as the snack offers it: the two moves go back, then the folder itself
  cx.LOG.push({ id: 'e4', op: 'retract', body: { of: 'e3' } });
  cx.LOG.push({ id: 'e5', op: 'retract', body: { of: 'e2' } });
  assert.equal(at(cx.DRV(), 'home:k1'), '', 'moves undone: back at the top while the folder still stands');
  assert.equal(at(cx.DRV(), 'home:k2'), '', 'same for the other item');
  cx.LOG.push({ id: 'e6', op: 'retract', body: { of: 'e1' } });
  const d = cx.DRV();
  assert.equal(at(d, 'home:k1'), '', 'the retracted move places nothing: back at the top');
  assert.equal(at(d, 'home:k2'), '', 'same for the other item');
  assert.equal(d.folders.length, 0, 'and the undone folder is gone');
});

test('a newer move still wins, and undoing it falls back to the earlier one', () => {
  const cx = world();
  cx.LOG.push({ id: 'e1', op: 'folder+', body: { id: 'f1', sec: 'home', name: 'One', parent: null } });
  cx.LOG.push({ id: 'e2', op: 'folder+', body: { id: 'f2', sec: 'home', name: 'Two', parent: null } });
  cx.LOG.push({ id: 'e3', op: 'in=', body: { ref: 'home:k1', sec: 'home', folder: 'f1' } });
  cx.LOG.push({ id: 'e4', op: 'in=', body: { ref: 'home:k1', sec: 'home', folder: 'f2' } });
  assert.equal(at(cx.DRV(), 'home:k1'), 'f2', 'the later move wins');
  cx.LOG.push({ id: 'e5', op: 'retract', body: { of: 'e4' } });
  assert.equal(at(cx.DRV(), 'home:k1'), 'f1', 'undo reveals the earlier move, not the top');
});

test('removing the folder lets what is inside back out to the top', () => {
  const cx = world();
  cx.LOG.push({ id: 'e1', op: 'folder+', body: { id: 'f1', sec: 'home', name: 'Folder', parent: null } });
  cx.LOG.push({ id: 'e2', op: 'in=', body: { ref: 'home:k1', sec: 'home', folder: 'f1' } });
  cx.LOG.push({ id: 'e3', op: 'retract', body: { of: 'e1' } });
  const d = cx.DRV();
  assert.equal(d.folders.length, 0, 'the folder is gone');
  assert.equal(at(d, 'home:k1'), '', 'its item is back at the top');
});

test('command-Z presses Undo: the notice keeps its offer, and typing keeps its own undo', () => {
  assert.ok(page.includes('let snackT=0,snackUndo=null;'), 'the last offered Undo is kept');
  assert.ok(page.includes('u.onclick=()=>{b.remove();snackUndo=null;run();}'), 'pressing it spends it, once');
  assert.ok(page.includes("e.key==='z'||e.key==='Z'") && page.includes("querySelector('#snack button')"), 'command-Z (or control-Z) presses the notice first, else the last offer');
  assert.ok(page.includes("closest('input,textarea,select,[contenteditable=") && page.includes('.be'), 'never from inside a place where you type');
});

test('Move to a folder offers Undo like a desk drag does', () => {
  assert.ok(code.includes("snack('Moved', 'Undo', () => act('retract', { of: r.id }))"), 'moveTo offers the same way back');
});
