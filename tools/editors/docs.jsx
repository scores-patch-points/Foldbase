// BlockNote (MPL-2.0): a block editor. The page keeps the data (one log entry per block); this only edits.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from '@blocknote/core';
import { BlockNoteView } from '@blocknote/mantine';
import { BlockNoteViewRaw, useCreateBlockNote } from '@blocknote/react';
import '@blocknote/core/style.css';
import '@blocknote/mantine/style.css';

// no blocks that load from an outside address or need a file server: text, headings, lists, checklists, quotes, code, tables
const { image, video, audio, file, ...specs } = defaultBlockSpecs;
const schema = BlockNoteSchema.create({ blockSpecs: specs });

export function mount(el, { blocks, onChange, theme = 'light', editable = true }) {
  const api = {};
  let quiet = false;
  function Editor({ dark }) {
    const editor = useCreateBlockNote({ schema, initialContent: blocks && blocks.length ? blocks : undefined });
    api.editor = editor;
    return <BlockNoteView editor={editor} theme={dark} editable={editable} onChange={() => { if (!quiet) onChange && onChange(); }} />;
  }
  const root = createRoot(el);
  flushSync(() => root.render(<Editor dark={theme} />));
  return {
    blocks: () => api.editor.document,
    cursor: () => { try { return api.editor.getTextCursorPosition().block.id; } catch (e) { return null; } },
    focused: () => el.contains(document.activeElement),
    html: (list) => api.editor.blocksToHTMLLossy(list),
    /** take in what another device wrote. The page calls this only when nothing typed here is waiting to be saved. Blocks that did not
     *  change are not touched, so the caret stays where it is unless its own paragraph changed. */
    replace(next) {
      quiet = true;
      try {
        const now = api.editor.document, same = (a, b) => JSON.stringify([a.type, a.props, a.content, a.children]) === JSON.stringify([b.type, b.props, b.content, b.children]);
        if (next.length <= now.length && next.every((b, i) => now[i].id === b.id)) { next.forEach((b, i) => { if (!same(now[i], b)) api.editor.updateBlock(b.id, b); }); }
        else {
          const here = this.focused() ? this.cursor() : null;
          api.editor.replaceBlocks(now, next);
          if (here) { try { api.editor.setTextCursorPosition(here, 'end'); } catch (e) { /* that paragraph is gone */ } }
        }
      } finally { queueMicrotask(() => { quiet = false; }); }
    },
    undo: () => api.editor.undo(), redo: () => api.editor.redo(),
    destroy: () => root.unmount(),
  };
}

/** words from another format, as blocks */
export async function parse(text, kind) {
  const editor = BlockNoteEditor.create({ schema });
  return JSON.parse(JSON.stringify(await (kind === 'html' ? editor.tryParseHTMLToBlocks(text) : editor.tryParseMarkdownToBlocks(text))));
}
