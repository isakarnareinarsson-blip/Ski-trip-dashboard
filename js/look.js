// The two looks. 'live' opens with the real Trysil webcam; 'piste' is the drawn piste map in blue and white.
// Each phone remembers its own choice.
import { el, cams, local, fmt } from './core.js';

export const LOOKS = { live: 'Live camera', piste: 'Piste map' };
export const currentLook = () => (local.get('look') === 'piste' ? 'piste' : 'live');
const listeners = new Set();
export function applyLook() {
  const id = currentLook();
  document.documentElement.dataset.look = id;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', id === 'piste' ? '#F4F8FC' : '#FFFFFF');
}
export function setLook(id) { local.set('look', id); applyLook(); listeners.forEach((fn) => fn(id)); }
export const onLook = (fn) => listeners.add(fn);

/* ---------- the big opening picture, shown only in the live look ---------- */
export function hero(container) {
  const photo = el('img', { class: 'look-photo', alt: '', referrerpolicy: 'no-referrer', hidden: true });
  const credit = el('p', { class: 'look-credit' });
  const label = el('p', { class: 'look-label' }), big = el('p', { class: 'look-big num' }), sub = el('p', { class: 'look-sub' });
  const root = el('div', { class: 'look-hero' }, photo, credit, el('div', { class: 'look-words' }, label, big, sub));
  container.append(root);
  let data = { big: '', label: '', sub: '' }, timer = null, visible = false, tried = 0;

  function draw() {
    label.textContent = data.label || ''; big.textContent = data.big || ''; sub.textContent = data.sub || '';
    root.dataset.size = data.big?.length > 3 ? 'long' : 'short';
  }
  async function snap() {
    if (currentLook() !== 'live' || document.hidden || !visible) return;
    tried = Date.now();
    try {
      const list = await cams();
      const cam = list.find((c) => String(c.id) === '39') || list[0];
      const next = new Image();
      next.referrerPolicy = 'no-referrer';
      next.src = `https://www.skistar.com/LpvImageService/WebcamImage/${encodeURIComponent(cam.image)}/1024`;
      await next.decode();
      photo.src = next.src; photo.hidden = false;
      const name = new DOMParser().parseFromString(cam.name, 'text/html').body.textContent;
      photo.alt = 'Webcam at ' + name;
      credit.textContent = `${name}, SkiStar camera, fetched ${fmt.time(new Date())}`;
    } catch { if (photo.hidden) credit.textContent = 'The Trysil camera is not answering right now'; }
  }
  const wake = () => { if (visible && !document.hidden && Date.now() - tried > 110000) snap(); };
  document.addEventListener('visibilitychange', wake);
  listeners.add(() => { draw(); if (visible) snap(); });
  return {
    set(d) { data = { ...data, ...d }; draw(); },
    show() { visible = true; draw(); wake(); clearInterval(timer); timer = setInterval(wake, 120000); },
    hide() { visible = false; clearInterval(timer); },
  };
}
