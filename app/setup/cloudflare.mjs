// setup/cloudflare.mjs: the setup steps (flow.mjs) as run on a person's own computer, which may call Cloudflare directly.
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as flow from './flow.mjs';

export const { API, TERMS, PRIVACY, scriptName } = flow;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const modules = async (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
export const solve = (challenge) => flow.solve(challenge, sha256);
export const setUpInbox = (options) => flow.setUpInbox({ sha256, modules, ...options });
