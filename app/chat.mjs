// chat.mjs: the app's browser-safe chat surface. The page and the tools load the chat
// through here — one import, the same names — so vendor/chat stays a pure pipe from the
// foldchat repo (byte-identical, pinned) and never carries an app-edited index.
// Only browser-safe modules are re-exported (no node-only pipe/runChat; the page asks
// through reader-client, and answering runs server-side). If two modules ever export the
// same name this file fails loudly on import instead of silently shadowing.
export * from './vendor/chat/chats.mjs';
export * from './vendor/chat/forget.mjs';
export * from './vendor/chat/ground.mjs';
export * from './vendor/chat/answer.mjs';
export * from './vendor/chat/view.mjs';
export * from './vendor/chat/extract.mjs';
export * from './vendor/chat/text.mjs';
export * from './vendor/chat/account.mjs';
