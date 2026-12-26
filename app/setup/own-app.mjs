// own-app.mjs: how a person makes their OWN Google app, so that Gmail in Mail depends on nobody else's. Foldbase knows the whole procedure: which page comes
// next, the one command that does the scripted part, what to press on each page, and what to take back at the end.
//
// IN THE DESKTOP APP (gmail-ui.js "Full access", desktop/gmail-signin.cjs) the pages are opened inside the app, the project is made by gcloud where the person has it,
// and the downloaded client file is taken in by itself. That sign-in asks for FULL_SCOPES.
//
// THE PERSON PRESSES EVERY BUTTON ON GOOGLE'S PAGES, and nothing here clicks, types or reads them. Read 2026-12-14: Google's terms bar "using automated means to
// access content" against a site's machine-readable instructions (policies.google.com/terms), and console.cloud.google.com/robots.txt disallows everything to all
// robots. Do not make this drive those pages without the owner deciding that with those two facts in front of them.

/** what gets switched on in the person's project. Switching one on grants nothing: a sign-in still asks for its own permissions. */
export const APIS = ['gmail.googleapis.com', 'drive.googleapis.com', 'calendar-json.googleapis.com', 'people.googleapis.com'];

/** what the desktop app's "Full access" sign-in asks for: everything in Gmail, Drive, Calendar and Contacts. drive.appdata is named beside drive because the app's own
 *  hidden folder is not part of drive. What the app itself does with it is narrower, and desktop/gmail-signin.cjs holds its page to that. */
export const FULL_SCOPES = ['https://mail.google.com/', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/contacts'];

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

/** the client file Google's console downloads -> { clientId, clientSecret }, or null if it is not the kind asked for */
export function clientFrom(text, desktop) {
  let c = null; try { const j = JSON.parse(text); c = desktop ? j.installed : j.web; } catch { /* not that file */ }
  return c && typeof c.client_id === 'string' ? { clientId: c.client_id, clientSecret: String(c.client_secret || '') } : null;
}

/** the project a downloaded client file belongs to, or '' */
export function projectOf(text) { try { const j = JSON.parse(text); return String((j.installed || j.web).project_id || ''); } catch { return ''; } }

/** the console's pages for one project, for the desktop app's short way. `account` keeps the console on the right one of several signed-in accounts. */
export function ownPages(project, at, account = '') {
  if (!isProjectId(project)) throw new Error('not a project id');
  const page = (path) => `${at.console}${path}?project=${project}${account ? `&authuser=${encodeURIComponent(account)}` : ''}`;
  return { app: page('/auth/overview'), client: page('/auth/clients/create'), terms: page('/welcome'), shell: at.shell, twoStep: at.twoStep };
}

/** the procedure: [{ id, title, open, say: [..], command?, done: 'person' | 'file' | 'allow' }]. `at` names the pages (gmail-read.mjs endpoints). */
export function steps({ project, desktop, redirect = '', at }) {
  const console_ = (path) => `${at.console}${path}?project=${encodeURIComponent(project)}`, name = projectName(project);
  return [
    { id: 'twostep', title: 'Turn on 2-Step Verification', open: at.twoStep, done: 'person', say: ['Google’s console requires it. If yours is already on, go on.'] },
    { id: 'project', title: 'Make the project', open: at.shell, command: shellCommand(project), done: 'person',
      say: ['Copy the command, paste it into Cloud Shell and press Enter. It makes your project and switches on Gmail, Drive, Calendar and Contacts.', 'If Google asks you to accept its terms or to authorize Cloud Shell, that is yours to decide.'] },
    { id: 'consent', title: 'Say what the app is', open: console_('/auth/overview'), done: 'person',
      say: [`Press Get started. App name: ${name}. Support email: your address.`, 'Audience: Personal if it is offered (only you, no weekly sign-in), otherwise External.', 'Agree to the policy if you do, then Create.', 'If you chose External, add your own address under Audience, Test users.'] },
    { id: 'client', title: 'Make the sign-in client', open: console_('/auth/clients/create'), done: 'file',
      say: desktop ? [`Application type: Desktop app. Name: ${name}. Press Create.`, 'Press Download JSON. If you do that in Browse, Foldbase takes the file in by itself; otherwise choose it below.']
        : [`Application type: Web application. Name: ${name}.`, `Under Authorized redirect URIs add exactly: ${redirect}`, 'Press Create, then Download JSON, and choose that file below.'] },
    { id: 'allow', title: 'Sign in', open: '', done: 'allow', say: ['Press the button. Google opens its own page; read what it asks, and press Allow if you agree.'] },
  ];
}
