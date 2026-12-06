// Word files edited as Word files: @eigenpal/docx-editor (Apache-2.0) opens the .docx and writes the .docx. Nothing is fetched from outside.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { DocxEditor } from '@eigenpal/docx-editor-react';
import { setGoogleFontsEnabled } from '@eigenpal/docx-editor-core/utils';
import '@eigenpal/docx-editor-react/styles.css';

setGoogleFontsEnabled(false);
export function mount(el, { bytes, dark, onChange, onError }) {
  const root = createRoot(el), ref = React.createRef(); let ready = false;
  setTimeout(() => { ready = true; }, 1500);   // the editor reports its own first layout as a change
  root.render(<DocxEditor ref={ref} documentBuffer={bytes.slice().buffer} mode="editing" colorMode="light" showFileOpen={false} showHelpMenu={false} showOutlineButton={false} initialZoom={Math.min(1, Math.max(0.45, el.clientWidth / 850))} onChange={() => { if (ready) onChange(); }} onError={(e) => onError && onError(e)} style={{ height: '100%' }} />);
  // zoomed out to fit a narrow screen, the page sits off to one side of its unzoomed width: bring it into the middle, once
  let tries = 0; const centre = setInterval(() => {
    const sc = el.querySelector('.docx-editor__scroll-container'), pg = el.querySelector('.layout-page');
    if (sc && pg) { const p = pg.getBoundingClientRect(), s = sc.getBoundingClientRect(); sc.scrollLeft += p.left - s.left - Math.max(0, (sc.clientWidth - p.width) / 2); clearInterval(centre); }
    if (++tries > 40) clearInterval(centre);
  }, 200);
  return { async save() { const b = await ref.current.save(); if (!b) throw new Error('the editor gave nothing back'); return new Uint8Array(b); }, view: () => ref.current && ref.current.getEditorRef(), destroy: () => { clearInterval(centre); root.unmount(); } };
}
