// Univer (Apache-2.0): a spreadsheet with formulas. The page keeps the data (changed cells become log entries); this only edits.
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import en from '@univerjs/preset-sheets-core/locales/en-US';
import '@univerjs/preset-sheets-core/lib/index.css';

export function mount(el, { workbook, onChange, onSelect, dark = false, editable = true, preview = false, phone = false }) {
  const { univerAPI } = createUniver({ locale: LocaleType.EN_US, locales: { [LocaleType.EN_US]: mergeLocales(en) }, darkMode: dark, presets: [UniverSheetsCorePreset({ container: el, ...(preview || phone ? { header: false, toolbar: false, formulaBar: false, contextMenu: false, footer: { statisticBar: false, menus: false, zoomSlider: false } } : {}) })] });
  const book = univerAPI.createWorkbook(workbook);
  if (!editable) { try { book.setEditable(false); } catch (e) { /* view only is also enforced by the page, which saves nothing */ } }
  let quiet = false;
  const range = () => { const s = book.getActiveSheet(); return (s.getSelection() && s.getSelection().getActiveRange()) || s.getActiveRange() || s.getRange(0, 0); };
  const style = (r) => r.getCellStyleData() || {};
  const where = () => { try { const r = range(); return { a1: r.getA1Notation(), value: r.getValue(), formula: r.getFormula() || '', bold: !!style(r).bl, italic: !!style(r).it }; } catch (e) { return null; } };
  let last = '';
  const tell = () => { if (!onSelect) return; const w = where(), k = JSON.stringify(w); if (w && k !== last) { last = k; onSelect(w); } };
  const off = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (c) => { if (!quiet && /\.mutation\./.test(c.id)) onChange && onChange(); if (onSelect && /selection|mutation/.test(c.id)) setTimeout(tell, 0); });   // regex-ok: command id
  if (onSelect) setTimeout(tell, 400);
  return {
    book,
    where,
    /** write what was typed into the chosen cell: a formula, a number, or words */
    type(text, a1) { const r = a1 ? book.getActiveSheet().getRange(a1) : range(), t = String(text); r.setValue(t.startsWith('=') ? { f: t } : t.trim() !== '' && !Number.isNaN(Number(t)) ? Number(t) : t); setTimeout(tell, 50); },
    move(dr, dc) { const r = range(); try { book.getActiveSheet().getRange(r.getRow() + dr, r.getColumn() + dc).activateAsCurrentCell(); } catch (e) { /* at the edge */ } setTimeout(tell, 50); },
    format(what, value) {
      const r = range(), s = book.getActiveSheet();
      if (what === 'bold') r.setFontWeight(style(r).bl ? 'normal' : 'bold');
      else if (what === 'italic') r.setFontStyle(style(r).it ? 'normal' : 'italic');
      else if (what === 'underline') r.setFontLine('underline');
      else if (what === 'align') r.setHorizontalAlignment(value);
      else if (what === 'fill') r.setBackgroundColor(value);
      else if (what === 'color') r.setFontColor(value);
      else if (what === 'number') r.setNumberFormat(value);
      else if (what === 'row') s.insertRowAfter(r.getRow());
      else if (what === 'column') s.insertColumnAfter(r.getColumn());
      else if (what === 'clear') r.setValue('');
      setTimeout(tell, 50);
    },
    undo: () => univerAPI.undo(), redo: () => univerAPI.redo(),
    snapshot: () => book.save(),
    editing: () => !!el.querySelector('[data-u-comp="editor"]:focus') ,
    /** put in cells another device wrote: [sheetId, row, column, cell or null] */
    apply(cells) {
      quiet = true;
      try { for (const [sid, r, c, d] of cells) { const s = book.getSheetBySheetId(sid); if (!s) continue; const range = s.getRange(r, c); if (!d) range.clear(); else range.setValue(d); } }
      finally { setTimeout(() => { quiet = false; }, 0); }
    },
    destroy: () => { try { off.dispose(); } catch (e) { /* gone */ } univerAPI.dispose(); },
  };
}
