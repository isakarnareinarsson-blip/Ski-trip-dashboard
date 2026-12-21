// Phone notifications (web push). Contract: status(), enable(core), disable(core).
// enable() and disable() never throw: they tell the person what happened and return the new status.
import * as shared from './core.js';
const { local } = shared;

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const isIOSChrome = () => /CriOS/.test(navigator.userAgent);
export const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function status() {
  if (isIOS() && !isInstalled()) return 'needs-install';   // iPhone only allows web push from the Home Screen icon
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && local.get('push') ? 'on' : 'off';
}

const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const keyText = (buf) => buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';

async function registration() {
  if (!await navigator.serviceWorker.getRegistration()) await navigator.serviceWorker.register('./sw.js');
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, no) => setTimeout(() => no(new Error('no service worker')), 12000)),
  ]);
}

async function subscribe(core, fresh = false) {
  const key = core.state.vapid.replace(/=+$/, '');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && (fresh || keyText(sub.options.applicationServerKey) !== key)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const { endpoint, keys } = sub.toJSON();
  await core.act('push.add', { endpoint, p256dh: keys.p256dh, auth: keys.auth });
  local.set('push', { endpoint, key, person: core.state.me });
}

export async function enable(core = shared) {
  const now = status();
  if (now === 'needs-install') { core.toast('Add this page to your Home Screen first. The steps are under Crew.', true); return now; }
  if (now === 'unsupported') { core.toast('This browser cannot show notifications.', true); return now; }
  if (core.MOCK) { core.toast('Practice mode: notifications only work on the real page.'); return now; }
  if (!core.state?.vapid) { core.toast('Notifications are not set up on the server yet.', true); return now; }
  try {
    // Must be the first thing awaited, or iPhone forgets that this came from a tap.
    const answer = await Notification.requestPermission();
    if (answer !== 'granted') { core.toast(answer === 'denied' ? 'Notifications are blocked on this phone.' : 'Notifications are still off.', true); return status(); }
    await subscribe(core);
    core.toast('Notifications are on for this phone.');
  } catch (e) {
    console.warn('push', e);
    core.toast(e?.message === 'offline' ? 'No connection. Try again when you have signal.' : 'Could not turn on notifications. Please try again.', true);
  }
  return status();
}

export async function disable(core = shared) {
  const saved = local.get('push');
  local.del('push');
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    const endpoint = sub?.endpoint || saved?.endpoint;
    // Even if the server cannot be told now, unsubscribing makes the address dead and the server drops it later.
    await sub?.unsubscribe();
    if (endpoint) await core.act('push.del', { endpoint });
    core.toast('Notifications are off for this phone.');
  } catch (e) { console.warn('push', e); core.toast('Notifications are off here. The list updates when you have signal.'); }
  return status();
}

/** Quiet repair once per visit: new server key, new login, or an address the phone company dropped. */
async function repair(core) {
  if (core.MOCK || status() !== 'on' || !core.state?.vapid) return;
  const saved = local.get('push');
  const sub = await (await registration()).pushManager.getSubscription();
  const listed = core.person(core.state.me).push;
  if (sub && listed && saved.endpoint === sub.endpoint && saved.person === core.state.me && saved.key === core.state.vapid.replace(/=+$/, '')) return;
  await subscribe(core, !listed && saved.person === core.state.me);
}
const stop = shared.onState(() => { if (shared.online) { stop(); repair(shared).catch((e) => console.warn('push', e)); } });
