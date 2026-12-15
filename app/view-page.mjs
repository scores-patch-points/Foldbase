// view-page.mjs: what view.html does with a link (doc-link.mjs). The link's own secrets are after the #, which a browser never sends to a server.
import { openLink } from './doc-link.mjs';
import { contentOf, PAGE_CSS } from './publish-site.mjs';

const style = document.createElement('style');
style.textContent = PAGE_CSS;
document.head.appendChild(style);
const main = document.getElementById('page');

async function show() {
  try {
    const page = await openLink(location.hash);
    document.title = page.title || 'Shared page';
    main.innerHTML = contentOf(page);
  } catch (e) {
    document.title = 'Shared page';
    main.textContent = (e && e.message) || 'This link could not be opened.';
  }
}
addEventListener('hashchange', show);
show();
