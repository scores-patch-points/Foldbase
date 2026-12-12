#!/usr/bin/env node
// reader.mjs: this app beside the real reader (node app/reader.mjs). The backend is the app's own
// (serve-reader.mjs: the app's paths and lean requirements, not the upstream server); the chat
// modules it answers with are piped in byte-identical from the foldchat repo (vendor/chat).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.APP ||= path.dirname(fileURLToPath(import.meta.url));
await import('./serve-reader.mjs');
