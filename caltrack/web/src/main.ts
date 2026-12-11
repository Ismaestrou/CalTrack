// CalTrack web client entry point: hash router and app shell.
import { currentUser, setUnauthorizedHandler } from './api.js';
import { $, errorMessage, esc } from './ui.js';
import { renderAuth } from './views/auth.js';
import { renderDashboard } from './views/dashboard.js';
import { renderDiary } from './views/diary.js';
import { renderGoals } from './views/goals.js';
import { renderScan } from './views/scan.js';

type Cleanup = (() => void) | void;
type View = (root: HTMLElement, params: URLSearchParams) => Cleanup | Promise<Cleanup>;

const routes: Record<string, View> = {
  dashboard: (root) => renderDashboard(root),
  scan: (root) => renderScan(root),
  diary: (root, params) => renderDiary(root, params),
  goals: (root) => renderGoals(root),
};

const main = $('#main');
const nav = $('#nav');
let cleanup: Cleanup;
let notice: string | undefined;

/** Navigates to a hash route, re-rendering even when the hash does not change. */
function go(hash: string): void {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function parseHash(): { name: string; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, query = ''] = raw.split('?');
  return { name: name || 'dashboard', params: new URLSearchParams(query) };
}

async function route(): Promise<void> {
  if (typeof cleanup === 'function') cleanup();
  cleanup = undefined;
  const { name, params } = parseHash();

  if (!currentUser()) {
    nav.hidden = true;
    document.body.classList.add('signed-out');
    renderAuth(main, () => { notice = undefined; go('#/dashboard'); }, notice);
    return;
  }
  document.body.classList.remove('signed-out');
  nav.hidden = false;

  const view = routes[name];
  if (!view) {
    location.hash = '#/dashboard';
    return;
  }
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#/${name}`));
  try {
    cleanup = await view(main, params);
  } catch (err) {
    if (!currentUser()) return; // session expired: the unauthorized handler re-routes
    main.innerHTML = `<div class="card error-card"><h2>Something went wrong</h2><p>${esc(errorMessage(err))}</p>
      <button class="btn ghost" type="button" id="retry">Try again</button></div>`;
    $('#retry', main).addEventListener('click', route);
  }
  main.focus({ preventScroll: true });
}

setUnauthorizedHandler(() => {
  notice = 'Your session has expired. Please log in again.';
  go('#/login');
});

window.addEventListener('hashchange', route);
route();
