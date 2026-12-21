// Shared toolkit: talks to the database, keeps the latest trip data, and has small UI helpers.
import ICONS from './icons.js';

export const SUPABASE_URL = 'https://unhfwhjgzfhwqlqzevah.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_UwYMKCovbooTjS6vYA7JWg_M6DJAxNz'; // public key, safe to publish
export const TRIP = {
  ferryOut: new Date('2026-12-26T08:00:00+01:00'),
  queueOut: new Date('2026-12-26T07:00:00+01:00'),
  ferryHome: new Date('2027-01-02T15:45:00+01:00'),
  first: '2026-12-26', last: '2027-01-02',
  cabin: { lat: 61.3327, lng: 12.1777 },
};
export const MOCK = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('mock');

/* ---------- saved on this phone ---------- */
export const local = {
  get(k, d = null) { try { const v = localStorage.getItem('trip.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('trip.' + k, JSON.stringify(v)); } catch { /* storage full or off */ } },
  del(k) { try { localStorage.removeItem('trip.' + k); } catch { /* ignore */ } },
};

/* ---------- server ---------- */
const mock = MOCK ? await import('../dev/mock.js') : null;
export class ApiError extends Error {}
async function post(path, body) {
  let r;
  try {
    r = await fetch(SUPABASE_URL + path, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ApiError('offline'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = String(d.message || d.error || r.status);
    if (m.includes('not_signed_in')) { local.del('token'); local.del('state'); location.reload(); }
    throw new ApiError(m);
  }
  return d;
}
const rpc = (fn, args) => mock ? mock.rpc(fn, args) : post('/rest/v1/rpc/' + fn, args);
export const token = () => MOCK ? 'mock' : local.get('token');
export const names = (pin) => rpc('trip_names', { p_pin: pin });
export async function login(pin, person) {
  const r = await rpc('trip_login', { p_pin: pin, p_person: person });
  if (r.token) local.set('token', r.token);
  return r;
}

/* ---------- live trip data ---------- */
export let state = MOCK ? null : local.get('state');   // last known data, so the app opens without signal
export let online = true;
const listeners = new Set();
export const onState = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
let loading = null, again = false;
export function refresh() {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try { state = await rpc('trip_state', { p_token: token() }); online = true; local.set('state', state); }
    catch (e) { online = false; if (!state) throw e; }
    finally { loading = null; }
    listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
    if (again) { again = false; return refresh(); }
    return state;
  })();
  return loading;
}
let channel = null;
const tell = () => channel?.send({ type: 'broadcast', event: 'changed', payload: {} });
/** Save a change, e.g. act('bring.add', { item }). Throws ApiError when it fails. */
export async function act(action, payload = {}) {
  const r = await rpc('trip_act', { p_token: token(), p_action: action, p: payload });
  tell(); await refresh(); return r;
}
/** Send a ping or a reply as a phone notification: push('ping', { ping }) or push('reply', { ping_id, answer }). */
export async function push(type, body) {
  const b = { type, token: token(), ...body };
  const r = mock ? await mock.push(b) : await post('/functions/v1/trip-push', b);
  tell(); await refresh(); return r;
}
export async function cams() {
  if (mock) return mock.cams();
  const r = await fetch(SUPABASE_URL + '/functions/v1/trip-cams', { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new ApiError('cams');
  return (await r.json()).cams;
}
/** Instant updates: other phones only hear "something changed" and then fetch the data with their own login. */
export function goLive() {
  const poll = () => { if (!document.hidden) refresh().catch(() => {}); };
  setInterval(poll, 30000);
  document.addEventListener('visibilitychange', poll);
  addEventListener('online', poll);
  if (MOCK || !window.supabase || !state) return;
  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  channel = db.channel('trip-' + state.channel);
  channel.on('broadcast', { event: 'changed' }, () => refresh().catch(() => {})).subscribe();
}

/* ---------- UI helpers ---------- */
/** el('button', { class: 'btn', onclick: fn }, 'Text', child). Text is always inserted safely. */
export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
    else if (k in n && typeof v !== 'string' && k !== 'list') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(9).filter((c) => c != null && c !== false));
  return n;
}
export function icon(name, size = 20) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) s.setAttribute(k, v);
  s.innerHTML = ICONS[name] || ICONS.info; // fixed shapes from icons.js, never user text
  return s;
}
export const person = (name) => state?.people.find((p) => p.name === name) || { name, color: '#4B5D85', kind: 'adult' };
export const adults = () => state.people.filter((p) => p.kind === 'adult');
export function avatar(name, size = 32) {
  return el('span', { class: 'avatar', title: name, style: { '--c': person(name).color, '--s': size + 'px' } }, name.slice(0, 2));
}
let toastTimer;
export function toast(msg, bad = false) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 3500);
}
export const oops = (e) => toast(e?.message === 'offline' ? 'No connection. Try again when you have signal.' : e?.message === 'slow_down' ? 'Easy! Wait a minute before the next ping.' : 'That didn\'t save. Please try again.', true);
/** Bottom sheet. sheet('Title', node) returns a function that closes it. */
export function sheet(title, ...body) {
  const d = el('dialog', { class: 'sheet', 'aria-label': title });
  const close = () => d.close();
  d.append(el('div', { class: 'sheet-head' }, el('h2', {}, title), el('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x'))), el('div', { class: 'sheet-body' }, ...body));
  d.addEventListener('click', (e) => { if (e.target === d) close(); });
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal(); return close;
}
const tz = 'Europe/Oslo';
export const fmt = {
  time: (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }),
  day: (d) => new Date(String(d).length === 10 ? d + 'T12:00:00+01:00' : d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }),
  iso: (d = new Date()) => new Date(d).toLocaleDateString('sv-SE', { timeZone: tz }),
  ago: (d) => { const m = Math.max(0, Math.round((Date.now() - new Date(d)) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; },
  mins: (m) => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); },
};
