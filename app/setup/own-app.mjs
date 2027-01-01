// own-app.mjs: how a person makes their OWN Google app, so that Gmail in Mail depends on nobody else's. Foldbase knows the whole procedure: which page comes
// next, the one command that does the scripted part, what to press on each page, and what to take back at the end.
//
// ONE CLIENT, of Google's "Web application" type, serves the desktop app, a browser and the Android app (app/GOOGLE-APP.md). Its two return addresses are below.
//
// IN THE DESKTOP APP (gmail-ui.js "Full access", desktop/gmail-signin.cjs) the pages are opened inside the app, the project is made by gcloud where the person has it,
// and the downloaded client file is taken in by itself. That sign-in asks for FULL_SCOPES.
//
// THE PERSON PRESSES EVERY BUTTON ON GOOGLE'S PAGES, and nothing here clicks, types or reads them. Read 2026-12-14: Google's terms bar "using automated means to
// access content" against a site's machine-readable instructions (policies.google.com/terms), and console.cloud.google.com/robots.txt disallows everything to all
// robots. Do not make this drive those pages without the owner deciding that with those two facts in front of them.

/** what gets switched on in the person's project. Switching one on grants nothing: a sign-in still asks for its own permissions. */
export const APIS = ['gmail.googleapis.com', 'drive.googleapis.com', 'calendar-json.googleapis.com', 'people.googleapis.com', 'forms.googleapis.com'];

/** what the desktop app's "Full access" sign-in asks for: everything in Gmail, Drive, Calendar and Contacts. drive.appdata is named beside drive because the app's own
 *  hidden folder is not part of drive. What the app itself does with it is narrower, and desktop/gmail-signin.cjs holds its page to that. */
export const FULL_SCOPES = ['https://mail.google.com/', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/contacts'];

export const SITE = 'https://foldbase.org';
export const WEB_CALLBACK = `${SITE}/google-callback.html`;                     // a browser, and the way back into the Android app
export const LOCAL_CALLBACK = 'http://localhost:8893/google-callback.html';     // the desktop app, listening on this computer
/** the words the console has to be given, for the clipboard. A client is published only with a home page and two policy pages. */
export const COPY = { home: `${SITE}/`, privacy: `${SITE}/privacy.html`, terms: `${SITE}/terms.html`, domain: 'foldbase.org', origin: SITE, 'redirect-web': WEB_CALLBACK, 'redirect-local': LOCAL_CALLBACK };

// WHAT THE PROJECT IS CALLED says nothing about what it is for, so that a list of someone's Google projects or connected apps does not say they use Foldbase: the id is two
// made-up words and a number, and the two words are the name of the project, of the app on Google's consent screen and of its sign-in client. (A web client's redirect
// address still names the site it comes back to.)
const pick = (from) => from[crypto.getRandomValues(new Uint32Array(1))[0] % from.length];
const word = () => Array.from({ length: 3 }, () => pick('bdfklmnprstvz') + pick('aeiou')).join('');
export const newProjectId = () => `${word()}-${word()}-${Array.from({ length: 4 }, () => pick('0123456789')).join('')}`;
export const isProjectId = (s) => /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(String(s));   // regex-ok: Google's project id format
/** the name that goes with a project id: its words, capitalised */
export const projectName = (project) => String(project).split('-').filter((p) => p && Number.isNaN(Number(p))).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');

/** for Google's Cloud Shell: the one part Google offers a supported way to script */
export function shellCommand(project) {
  if (!isProjectId(project)) throw new Error('not a project id');   // it goes into a command line: nothing else may
  return `gcloud projects create ${project} --name="${projectName(project)}" && gcloud services enable ${APIS.join(' ')} --project=${project}`;
}

/** the client file Google's console downloads for a "Web application" client -> { clientId, clientSecret, redirects }, or null if it is not that kind */
export function clientFrom(text) {
  let c = null; try { c = JSON.parse(text).web; } catch { /* not that file */ }
  return c && typeof c.client_id === 'string' ? { clientId: c.client_id, clientSecret: String(c.client_secret || ''), redirects: Array.isArray(c.redirect_uris) ? c.redirect_uris.map(String) : [] } : null;
}

/** the project a downloaded client file belongs to, or '' */
export function projectOf(text) { try { const j = JSON.parse(text); return String((j.installed || j.web).project_id || ''); } catch { return ''; } }

/** the console's pages for one project, for the desktop app's short way. `account` keeps the console on the right one of several signed-in accounts. */
export function ownPages(project, at, account = '') {
  if (!isProjectId(project)) throw new Error('not a project id');
  const page = (path) => `${at.console}${path}?project=${project}${account ? `&authuser=${encodeURIComponent(account)}` : ''}`;
  return { app: page('/auth/overview'), branding: page('/auth/branding'), audience: page('/auth/audience'), client: page('/auth/clients/create'), terms: page('/welcome'), shell: at.shell, twoStep: at.twoStep };
}

/** the walkthrough a browser and the Android app show: [{ id, title, open, say: [..], command?, done: 'person' | 'file' | 'allow' }]. `at` names the pages
 *  (gmail-read.mjs endpoints), `redirect` is the return address of the copy being used. */
export function steps({ project, redirect = WEB_CALLBACK, at }) {
  const console_ = (path) => `${at.console}${path}?project=${encodeURIComponent(project)}`, name = projectName(project), origin = new URL(redirect).origin;
  return [
    { id: 'twostep', title: 'Turn on 2-Step Verification', open: at.twoStep, done: 'person', say: ['Google’s console requires it. If yours is already on, go on.'] },
    { id: 'project', title: 'Make the project', open: at.shell, command: shellCommand(project), done: 'person',
      say: ['Copy the command, paste it into Cloud Shell and press Enter. It makes your project and switches on Gmail, Drive, Calendar, Contacts and Forms.', 'If Google asks you to accept its terms or to authorize Cloud Shell, that is yours to decide.'] },
    { id: 'consent', title: 'Say what the app is', open: console_('/auth/overview'), done: 'person',
      say: [`Press Get started. App name: ${name}. Support email: yours. Audience: External. Contact: yours. Agree if you do, then Create.`,
        `Branding: home ${origin}/ , privacy ${origin}/privacy.html , terms ${origin}/terms.html , domain ${new URL(origin).hostname}. Save.`, 'Audience: Publish app, Confirm.'] },
    { id: 'client', title: 'Make the sign-in client', open: console_('/auth/clients/create'), done: 'file',
      say: [`Application type: Web application. Name: ${name}.`, `Authorized JavaScript origin: ${origin}`, `Authorized redirect URIs, both: ${redirect} and ${LOCAL_CALLBACK}`, 'Press Create, then Download JSON.'] },
    { id: 'allow', title: 'Sign in', open: '', done: 'allow', say: ['Press the button. Google opens its own page; read what it asks, and press Allow if you agree.'] },
  ];
}
