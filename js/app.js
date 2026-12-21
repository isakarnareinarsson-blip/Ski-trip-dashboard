// App frame: login, tabs and moving between sections.
import * as core from './core.js';
import { applyLook } from './look.js';
const { el, icon } = core;
const TABS = [
  { id: 'today', name: 'Today', icon: 'sun' },
  { id: 'drive', name: 'Drive', icon: 'car' },
  { id: 'mountain', name: 'Mountain', icon: 'mountain-snow' },
  { id: 'crew', name: 'Crew', icon: 'bell-ring' },
  { id: 'cabin', name: 'Cabin', icon: 'house' },
];
const EXTRA = ['games'];
const app = document.getElementById('app');
const views = {};
let current = null;

async function show() {
  const [id, param] = location.hash.slice(1).split('/');
  const name = TABS.some((t) => t.id === id) || EXTRA.includes(id) ? id : 'today';
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-current', t.dataset.id === name ? 'page' : 'false'));
  const main = document.getElementById('main');
  if (current && current !== name) { views[current].root.hidden = true; views[current].view?.hide?.(); }
  const changed = current !== name;
  current = name;
  if (!views[name]) {
    const root = el('section', { class: 'view view-' + name, id: 'view-' + name });
    views[name] = { root };
    main.append(root);
    try {
      const view = (await import(`./views/${name}.js`)).default;
      view.mount(root, core); view.update?.(core.state);
      views[name].view = view;
    } catch (e) {
      console.error(e); views[name].root.remove(); delete views[name]; current = null;
      core.toast('This section could not load. Check your connection.', true); return;
    }
  }
  if (current !== name) { views[name].root.hidden = true; return; }
  views[name].root.hidden = false;
  if (changed) scrollTo(0, 0);
  views[name].view?.show?.(param);
}

function frame() {
  app.replaceChildren(
    el('nav', { class: 'tabs', 'aria-label': 'Sections' }, TABS.map((t) => el('a', { class: 'tab', href: '#' + t.id, 'data-id': t.id }, icon(t.icon, 22), el('span', {}, t.name)))),
    el('div', { class: 'offline', id: 'offline', hidden: true }, 'No connection. Showing the last saved version.'),
    el('main', { id: 'main' }),
  );
  core.onState((s) => {
    document.getElementById('offline').hidden = core.online;
    for (const v of Object.values(views)) try { v.view?.update?.(s); } catch (e) { console.error(e); }
  });
  addEventListener('hashchange', show); show();
}

function loginScreen() {
  const pin = el('input', { class: 'pin', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', 'aria-label': 'Six-digit group code', placeholder: '••••••' });
  const msg = el('p', { class: 'login-msg', role: 'alert' });
  const box = el('div', { class: 'login-box' }, el('h1', {}, 'Trysil'), el('p', { class: 'muted' }, 'Enter the group code to get in.'), pin, msg);
  app.replaceChildren(el('div', { class: 'login' }, box));
  const errors = { bad: 'That code isn\'t right.', locked: 'Too many tries. Wait 15 minutes.' };
  pin.addEventListener('input', async () => {
    pin.value = pin.value.replace(/\D/g, '');
    if (pin.value.length < 6) return;
    const code = pin.value; pin.disabled = true; msg.textContent = 'Checking…';
    try {
      const r = await core.names(code);
      if (r.error) { msg.textContent = errors[r.error] || 'Something went wrong.'; pin.disabled = false; pin.value = ''; pin.focus(); return; }
      box.replaceChildren(el('h1', {}, 'Who are you?'), msg, el('div', { class: 'who' }, r.people.map((p) => el('button', {
        class: 'who-btn', style: { '--c': p.color }, onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { const l = await core.login(code, p.name); if (l.token) return start(); msg.textContent = errors[l.error] || 'Something went wrong.'; }
          catch { msg.textContent = 'No connection. Try again.'; }
          box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        } }, p.name))));
      msg.textContent = '';
    } catch { msg.textContent = 'No connection. Try again.'; pin.disabled = false; }
  });
  pin.focus();
}

applyLook();
async function start() {
  if (!core.token()) return loginScreen();
  if (!core.state) {
    try { await core.refresh(); }
    catch { app.replaceChildren(el('div', { class: 'login' }, el('div', { class: 'login-box' }, el('h1', {}, 'No connection'), el('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')))); return; }
    frame();
  } else { frame(); core.refresh().catch(() => {}); }
  core.goLive();
}
/* ---------- updates: a new version is fetched in the background and swapped in as one set ---------- */
const local = ['localhost', '127.0.0.1'].includes(location.hostname); // while developing, always use the files on disk
if ('serviceWorker' in navigator && (!local || location.search.includes('sw'))) {
  const sw = navigator.serviceWorker;
  let had = !!sw.controller;
  sw.register('./sw.js').then((reg) => {
    const busy = () => document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    const swap = () => { if (reg.waiting && (document.hidden || !busy())) reg.waiting.postMessage('switch'); };
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', swap));
    document.addEventListener('visibilitychange', () => { swap(); if (!document.hidden) reg.update().catch(() => {}); });
    setInterval(swap, 30000);
    swap();
  }).catch(() => {});
  sw.addEventListener('controllerchange', () => { if (had) location.reload(); had = true; });
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.go) location.hash = e.data.go; });
start();
