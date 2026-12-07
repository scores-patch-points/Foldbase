#!/usr/bin/env node
// reader.mjs: this app beside the real reader (node app/reader.mjs). The launcher itself is the chat's, vendored.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.APP ||= path.dirname(fileURLToPath(import.meta.url));
await import('./vendor/chat/serve-reader.mjs');
