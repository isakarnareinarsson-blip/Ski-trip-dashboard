// Mountain: is it good to ski today? Weather at the cabin and the top, daylight, webcams, lifts and the leaderboard.
import { PLACES, forecast, describe } from '../weather.js';

const SKISTAR = 'https://www.skistar.com';
const LINKS = {
  status: SKISTAR + '/en/ski-destinations/trysil/winter-in-trysil/weather-and-slopes/',
  map: SKISTAR + '/globalassets/bilder-nya-skistar.com/kartor/pistkartor-2627/1920x1400/1920_1400px_trysil_2627_ny.jpg',
  cams: SKISTAR + '/en/ski-destinations/trysil/winter-in-trysil/weather-and-slopes/webcams-trysil/',
};
const HOUR = 36e5, CAM_EVERY = 120e3, SURE_DAYS = 7;
let core, el, icon, root, ui = {};
let place = 'top', data = {}, failed = false, drawn = '', board = null, last = null;
const opened = new Set();

/* ---------- small helpers ---------- */
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  n.append(...kids.flat(9).filter((c) => c != null && c !== false)); return n;
};
const whole = (v) => String(Math.round(v) || 0).replace('-', '−');
const deg = (v) => (v == null ? '–' : whole(v) + '°');
const ms = (v) => (v == null ? '–' : whole(v));
const cm = (v) => (v == null ? '–' : v > 0 && v < 1 ? '<1' : whole(v));
const hourOf = (t) => Number(core.fmt.time(t).slice(0, 2));
const known = (list) => list.filter((v) => v != null);
const max = (list) => (known(list).length ? Math.max(...known(list)) : null);
const min = (list) => (known(list).length ? Math.min(...known(list)) : null);
const total = (list) => (list.length && known(list).length === list.length ? list.reduce((a, b) => a + b, 0) : null);
const decode = (text) => new DOMParser().parseFromString(String(text), 'text/html').documentElement.textContent; // never runs anything
const moon = (size) => svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }));
const sky = (h, size) => (h.isDay === 0 && h.code != null && h.code <= 1 ? moon(size) : icon(describe(h.code).icon, size));
const inTrip = (d) => d >= core.TRIP.first && d <= core.TRIP.last;

/* ---------- verdict ---------- */
/** Simple rules on the forecast for the top between 09 and 16. Worded as a guess on purpose. */
export function verdict(top, now = new Date()) {
  const late = hourOf(now) >= 15;
  const date = core.fmt.iso(+now + (late ? 24 * HOUR : 0));
  const start = +new Date(date + 'T09:00:00+01:00');
  const from = Math.max(start, late ? 0 : +now - HOUR);
  const hours = top.allHours.filter((h) => +new Date(h.time) >= from && +new Date(h.time) <= start + 7 * HOUR);
  const before = top.allHours.filter((h) => +new Date(h.time) > start - 24 * HOUR && +new Date(h.time) <= start);
  const wind = max(hours.map((h) => h.wind)), gust = max(hours.map((h) => h.gust)), feels = min(hours.map((h) => h.feels));
  const warm = max(hours.map((h) => h.temp)), fresh = before.length === 24 ? total(before.map((h) => h.snowfall)) : null;
  const day = late ? 'tomorrow' : 'today';
  if (wind == null || feels == null) return { level: 'none', day, title: 'Not enough forecast data for a guess.', facts: '' };
  const foggy = hours.filter((h) => [45, 48, 75, 86].includes(h.code) || (h.visibility != null && h.visibility < 1000)).length > hours.length / 2;
  const wet = hours.some((h) => (h.code >= 51 && h.code <= 67) || [80, 81, 82].includes(h.code));
  const clear = hours.filter((h) => h.code != null && h.code <= 2).length >= hours.length / 2 && !foggy;
  const [level, title] =
    wind >= 20 || gust >= 28 ? ['black', 'Very strong wind. Many lifts will probably close.']
    : feels <= -35 ? ['black', 'Dangerously cold. Bare skin can freeze in minutes.']
    : wind >= 14 || gust >= 20 ? ['red', feels <= -25 ? 'Strong wind and frostbite risk. Some lifts may close.' : 'Strong wind. Some lifts may close.']
    : feels <= -25 ? ['red', 'Frostbite risk. Cover all skin and take warm breaks.']
    : wet ? ['blue', 'Could be wet. Rain or drizzle is possible at the top.']
    : foggy ? ['blue', fresh >= 5 ? 'Fresh snow, but it may be hard to see at the top.' : 'It may be hard to see at the top. Try lower runs.']
    : fresh >= 5 ? ['green', clear ? 'Fresh snow and good visibility. Go early.' : 'Fresh snow. Go early.']
    : clear ? ['green', 'Looks like a good ski day with clear views.']
    : warm > 2 ? ['blue', 'Mild day. The snow may get soft.']
    : ['blue', 'Looks like a normal ski day.'];
  const facts = `Top, ${core.fmt.time(from > start ? hours[0].time : start)} to 16:00: wind up to ${ms(wind)} m/s` + (gust == null ? '' : `, gusts ${ms(gust)}`) + `, feels like ${deg(feels)} at the coldest` + (fresh == null ? '.' : `, ${cm(fresh)} cm new snow by morning.`);
  return { level, day, title, facts };
}
function drawVerdict() {
  if (!data.top) { ui.verdict.replaceChildren(); ui.verdict.hidden = true; return; }
  const v = verdict(data.top);
  ui.verdict.hidden = false;
  ui.verdict.replaceChildren(
    el('span', { class: 'mark ' + v.level, 'aria-hidden': 'true' }),
    el('div', {}, el('p', { class: 'small muted' }, `Our guess for ${v.day}`), el('h2', {}, v.title),
      v.facts && el('p', { class: 'small' }, v.facts), el('p', { class: 'small muted' }, 'Based on the forecast only. SkiStar decides which lifts run.')));
}

/* ---------- now ---------- */
function scene() {
  const piste = (d, c) => svg('path', { d, fill: 'none', stroke: `var(--${c})`, 'stroke-width': 4, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
  return svg('svg', { class: 'scene', viewBox: '0 0 360 200', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('path', { d: 'M0 128 C60 92 90 104 140 88 S300 78 360 116 V200 H0Z', class: 'far' }),
    svg('path', { d: 'M0 178 C70 160 120 60 205 44 C280 34 310 110 360 134 V200 H0Z', class: 'near' }),
    piste('M198 50 C176 84 150 92 132 124 S96 160 84 200', 'blue'), piste('M212 48 C206 92 186 110 184 146 S168 176 166 200', 'signal'),
    piste('M226 47 C246 84 232 112 244 146 S246 180 250 200', 'black'), piste('M240 48 C282 72 276 112 304 134 S326 176 334 200', 'green'),
    svg('path', { d: 'M214 45 L128 200', fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' }));
}
function pick(id) {
  place = id; core.local.set('mountain.place', id); drawn = ''; draw();
}
function drawNow() {
  const w = data[place], other = place === 'top' ? 'cabin' : 'top';
  for (const id of ['top', 'cabin']) {
    ui[id].setAttribute('aria-pressed', String(id === place));
    ui[id].querySelector('b').textContent = deg(data[id]?.current?.temp);
  }
  if (!w?.current) {
    ui.now.replaceChildren(el('p', { class: failed ? 'notice warn' : 'muted' }, failed
      ? (data[other] ? `The forecast for the ${place} could not load. The ${other} still works.` : 'The forecast could not load. It tries again by itself when you have signal.')
      : 'Getting the forecast…')); return;
  }
  const c = w.current, fact = (label, value, unit, note) => el('div', {}, el('dt', {}, label), el('dd', {}, el('b', {}, value), value === '–' ? null : ' ' + unit, note && el('span', {}, note)));
  ui.now.replaceChildren(
    el('div', { class: 'now-top' }, el('p', { class: 'big' }, deg(c.temp)),
      el('div', {}, el('p', { class: 'feels' }, 'Feels like ', el('b', {}, deg(c.feels))), el('p', { class: 'sky' }, sky(c, 22), describe(c.code).text))),
    el('dl', { class: 'facts' },
      fact('Wind', ms(c.wind), 'm/s', c.gust == null ? null : `gusts ${ms(c.gust)}`),
      fact('Snow, last 24 h', cm(w.snowLast24), 'cm', 'from the model'),
      fact('Snow, next 24 h', cm(w.snowNext24), 'cm', 'forecast'),
      fact('Snow depth', w.snowDepth == null ? '–' : 'about ' + w.snowDepth, 'cm', 'model estimate')),
    ui.age);
  drawAge();
}
function drawAge() {
  const w = data[place]; if (!w) return;
  ui.age.classList.toggle('old', w.stale);
  ui.age.textContent = (w.stale ? 'No new forecast right now. This one was saved ' : 'Forecast fetched ') + core.fmt.ago(w.fetchedAt) + '.';
}

/* ---------- next 24 hours ---------- */
function drawHours() {
  const all = data[place]?.hours.slice(0, 25) || [];
  ui.hoursBlock.hidden = known(all.map((h) => h.temp)).length < 2;
  if (ui.hoursBlock.hidden) return;
  const W = Math.max(280, ui.chart.clientWidth), L = 42, R = 10, T = 14, H = 130, S = 192, SH = 38, X = (i) => L + (i * (W - L - R)) / (all.length - 1);
  const temps = known(all.flatMap((h) => [h.temp, h.feels])), step = Math.max(...temps) - Math.min(...temps) > 12 ? 5 : 2;
  const lo = Math.floor(Math.min(...temps) / step) * step, hi = Math.max(lo + step * 2, Math.ceil(Math.max(...temps) / step) * step);
  const Y = (v) => T + ((hi - v) * (H - T)) / (hi - lo);
  const path = (key) => { let pen = 'M'; return all.map((h, i) => { if (h[key] == null) { pen = 'M'; return ''; } const p = `${pen}${X(i).toFixed(1)} ${Y(h[key]).toFixed(1)}`; pen = 'L'; return p; }).join(''); };
  const every = Math.ceil((hi - lo) / step / 4) * step, grid = [];
  for (let v = lo; v <= hi; v += every) grid.push(svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), svg('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, deg(v)));
  const top = Math.max(1, ...known(all.map((h) => h.snowfall))), slot = (W - L - R) / (all.length - 1), bw = Math.min(24, slot - 2);
  const bars = all.map((h, i) => { if (!h.snowfall || !i) return null; const bh = Math.max(3, (h.snowfall / top) * SH), x = X(i) - slot / 2 - bw / 2, r = Math.min(4, bh, bw / 2); return svg('path', { class: 'snow', d: `M${x} ${S}v${-(bh - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${bh - r}Z` }); });
  const most = max(all.slice(1).map((h) => h.snowfall)), mi = all.findIndex((h, i) => i && h.snowfall === most);
  const peak = most > 0 && svg('text', { x: Math.min(X(mi) - slot / 2, W - 16), y: S - Math.max(3, (most / top) * SH) - 5, 'text-anchor': 'middle' }, cm(most));
  const marks = all.map((h, i) => { if (hourOf(h.time) % 3 || X(i) > W - 12) return null; return [
    svg('text', { x: X(i), y: S + 20, 'text-anchor': 'middle' }, core.fmt.time(h.time).slice(0, 2)),
    svg('text', { x: X(i), y: S + 44, 'text-anchor': 'middle', class: 'strong' }, ms(h.wind))]; });
  const cross = svg('line', { y1: T, y2: S, class: 'cross' }), d1 = svg('circle', { r: 5, class: 'dot' }), d2 = svg('circle', { r: 5, class: 'dot feels' });
  const chart = svg('svg', { width: W, height: S + 52, viewBox: `0 0 ${W} ${S + 52}`, role: 'slider', tabindex: 0, 'aria-label': 'Weather hour by hour', 'aria-valuemin': 0, 'aria-valuemax': all.length - 1 },
    grid, svg('line', { x1: L, x2: W - R, y1: S, y2: S, class: 'grid' }),
    svg('text', { x: 0, y: S - 2 }, 'cm'), svg('text', { x: 0, y: S + 44 }, 'm/s'), peak,
    bars, marks, cross, svg('path', { d: path('feels'), class: 'line feels' }), svg('path', { d: path('temp'), class: 'line' }), d1, d2);
  let at = 0;
  const go = (i) => {
    at = Math.max(0, Math.min(all.length - 1, i)); const h = all[at], x = X(at);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x);
    for (const [dot, v] of [[d1, h.temp], [d2, h.feels]]) { dot.style.display = v == null ? 'none' : ''; if (v != null) { dot.setAttribute('cx', x); dot.setAttribute('cy', Y(v)); } }
    const text = [`${deg(h.temp)}, feels like ${deg(h.feels)}`, `${describe(h.code).text}, wind ${ms(h.wind)} m/s, snow ${cm(h.snowfall)} cm`];
    ui.readout.replaceChildren(el('b', { class: 'num' }, core.fmt.time(h.time)), el('span', {}, el('b', {}, text[0]), el('br'), text[1]));
    chart.setAttribute('aria-valuenow', at); chart.setAttribute('aria-valuetext', `${core.fmt.time(h.time)}: ${text.join('. ')}`);
  };
  const point = (e) => go(Math.round((e.clientX - chart.getBoundingClientRect().left - L) / slot));
  chart.addEventListener('pointermove', point); chart.addEventListener('pointerdown', point);
  chart.addEventListener('keydown', (e) => { const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (by) { e.preventDefault(); go(at + by); } });
  ui.chart.replaceChildren(chart); go(0);
  ui.table.replaceChildren(el('table', { class: 'num' }, el('thead', {}, el('tr', {}, ['Time', 'Temp', 'Feels', 'Wind', 'Gust', 'Snow'].map((t) => el('th', { scope: 'col' }, t)))),
    el('tbody', {}, all.map((h) => el('tr', {}, el('th', { scope: 'row' }, core.fmt.time(h.time)), [deg(h.temp), deg(h.feels), ms(h.wind), ms(h.gust), cm(h.snowfall)].map((t) => el('td', {}, t)))))),
    el('p', { class: 'small muted' }, 'Wind and gusts in m/s, snow in cm.'));
}

/* ---------- 14 days and daylight ---------- */
function drawDays() {
  const days = data[place]?.days || [];
  ui.daysBlock.hidden = !days.length; if (!days.length) return;
  const lo = min(days.map((d) => d.min)), hi = max(days.map((d) => d.max)), span = Math.max(1, hi - lo), today = core.fmt.iso(), out = [];
  days.forEach((d, i) => {
    const trip = inTrip(d.date), unsure = i >= SURE_DAYS;
    if (trip && (i === 0 || !inTrip(days[i - 1].date))) out.push(el('li', { class: 'divider trip' }, icon('flag', 18), el('b', {}, 'Our trip')));
    if (i === SURE_DAYS) out.push(el('li', { class: 'divider' + (trip ? ' trip' : '') }, icon('info', 18), 'Less certain from here. Use it as a hint.'));
    const w = describe(d.code), ok = d.min != null && d.max != null;
    const name = d.date === today ? 'Today' : core.fmt.day(d.date).replace(',', '').split(' ').slice(0, 2).join(' ');
    out.push(el('li', { class: (trip ? 'trip' : '') + (unsure ? ' unsure' : '') }, el('details', { open: opened.has(d.date), ontoggle: (e) => opened[e.target.open ? 'add' : 'delete'](d.date) },
      el('summary', {}, el('b', {}, name), el('span', { role: 'img', 'aria-label': w.text, title: w.text }, icon(w.icon, 22)),
        el('span', { class: 'num end' }, deg(d.min)),
        el('span', { class: 'range', 'aria-hidden': 'true' }, ok && el('i', { style: { left: ((d.min - lo) / span) * 100 + '%', right: ((hi - d.max) / span) * 100 + '%' } })),
        el('span', { class: 'num' }, deg(d.max)), el('span', { class: 'num end' + (d.snow >= 5 ? ' much' : '') }, cm(d.snow)), el('span', { class: 'num end' }, ms(d.wind))),
      el('p', { class: 'small' }, `${core.fmt.day(d.date)}. ${w.text}. Feels like ${deg(d.feelsMin)} at the coldest. Snow ${cm(d.snow)} cm. Wind up to ${ms(d.wind)} m/s, gusts ${ms(d.gust)}.` + (d.sunrise && d.sunset ? ` Light from ${core.fmt.time(d.sunrise)} to ${core.fmt.time(d.sunset)}.` : '')))));
  });
  ui.days.replaceChildren(...out);
}
function drawLight() {
  const d = data[place]?.days[0]; ui.lightBlock.hidden = !(d?.sunrise && d?.sunset); if (ui.lightBlock.hidden) return;
  const share = (t) => { const [h, m] = core.fmt.time(t).split(':'); return ((+h * 60 + +m) / 1440) * 100; };
  const a = share(d.sunrise), b = share(d.sunset);
  ui.light.replaceChildren(
    el('div', { class: 'sun-times' }, el('p', {}, 'Sunrise ', el('b', {}, core.fmt.time(d.sunrise))), el('p', {}, 'Sunset ', el('b', {}, core.fmt.time(d.sunset)))),
    el('div', { class: 'daybar', 'aria-hidden': 'true' }, el('i', { style: { left: a + '%', width: b - a + '%' } }), el('span', { style: { left: share(Date.now()) + '%' } })),
    el('p', { class: 'small muted' }, `${core.fmt.mins((new Date(d.sunset) - new Date(d.sunrise)) / 60000)} between sunrise and sunset today. The marker shows the time now.`));
}

/* ---------- webcams ---------- */
const cams = { at: 0, busy: false, seen: false, list: null, slides: new Map() };
const photo = (image, size) => `${SKISTAR}/LpvImageService/WebcamImage/${encodeURIComponent(image)}/${size}`;
function slide(cam) {
  const s = { cam, wanted: '' };
  s.img = el('img', { referrerpolicy: 'no-referrer', alt: '', decoding: 'async', hidden: true });
  s.msg = el('span', { class: 'cam-msg' }, 'Loading picture…');
  s.name = el('b', {}, ''); s.when = el('span', { class: 'small muted' }, '');
  s.btn = el('button', { class: 'cam-pic', onclick: () => (s.bad ? fill(s, true) : enlarge(s)) }, s.img, s.msg);
  s.node = el('li', {}, s.btn, el('p', { class: 'cam-name' }, s.name, s.when)); return s;
}
function fill(s, force = false) {
  s.name.textContent = s.cam.name; if (!s.bad) s.btn.setAttribute('aria-label', `Enlarge ${s.cam.name}`);
  if (!s.near || (s.wanted === s.cam.image && !force)) return;
  const image = s.wanted = s.cam.image, next = new Image();
  if (s.img.hidden) s.msg.textContent = 'Loading picture…';
  next.referrerPolicy = 'no-referrer';
  next.onload = () => { if (s.wanted !== image) return; s.bad = false; s.img.src = next.src; s.img.hidden = false; s.msg.hidden = true; s.when.textContent = ''; s.btn.setAttribute('aria-label', `Enlarge ${s.cam.name}`); };
  next.onerror = () => {
    if (s.wanted !== image) return;
    if (!s.img.hidden) { s.when.textContent = 'Older picture. The new one did not load.'; s.wanted = ''; return; }
    s.bad = true; s.msg.hidden = false; s.msg.textContent = 'This picture did not load. Tap to try again.'; s.btn.setAttribute('aria-label', `${s.cam.name}: picture did not load. Try again`);
  };
  next.src = photo(image, 1024);
}
function enlarge(s) {
  core.sheet(s.cam.name, el('img', { class: 'mountain-photo', src: s.img.src, alt: `Webcam picture from ${s.cam.name}` }),
    el('a', { class: 'btn quiet', href: s.img.src, target: '_blank', rel: 'noopener noreferrer' }, icon('maximize-2'), 'Open to zoom in'));
}
async function loadCams() {
  if (cams.busy) return; cams.busy = true;
  try {
    const list = (await core.cams()).filter((c) => c?.image);
    if (!list.length) throw new Error('empty');
    const ids = new Set(list.map((c) => c.id));
    for (const [id, s] of cams.slides) if (!ids.has(id)) { s.node.remove(); near.unobserve(s.node); cams.slides.delete(id); }
    for (const c of list) {
      const cam = { ...c, name: decode(c.name) };
      let s = cams.slides.get(c.id);
      if (s) s.cam = cam; else { s = slide(cam); s.node.dataset.cam = c.id; cams.slides.set(c.id, s); ui.cams.append(s.node); near.observe(s.node); }
      fill(s);
    }
    cams.list = list; ui.camMsg.className = 'small muted'; ui.camMsg.textContent = `${list.length} cameras. Swipe for more, tap a picture to enlarge it. Checked at ${core.fmt.time(new Date())}.`;
  } catch {
    ui.camMsg.className = 'notice warn';
    ui.camMsg.textContent = cams.list ? 'No new pictures right now. These may be old.' : 'The webcams could not load. It tries again by itself, or open them at SkiStar.';
  } finally { cams.at = Date.now(); cams.busy = false; }
}
const near = new IntersectionObserver((list) => list.forEach((e) => { const s = cams.slides.get(e.target.dataset.cam); if (s && e.isIntersecting) { s.near = true; fill(s); } }), { rootMargin: '200px' });
const camTick = () => { if (cams.seen && !document.hidden && !root.hidden && Date.now() - cams.at >= CAM_EVERY) loadCams(); };

/* ---------- load and draw ---------- */
function draw() {
  const key = [place, failed, core.fmt.iso(), hourOf(new Date()), ...['cabin', 'top'].map((id) => data[id] && data[id].fetchedAt + data[id].stale)].join('|');
  if (key === drawn) { drawAge(); return; }
  drawn = key; drawVerdict(); drawNow(); drawHours(); drawDays(); drawLight();
}
async function load() {
  if (root.hidden) return;
  const ids = ['cabin', 'top'], got = await Promise.allSettled(ids.map(forecast));
  got.forEach((r, i) => { if (r.status === 'fulfilled') data[ids[i]] = r.value; });
  failed = got.some((r) => r.status === 'rejected'); draw();
}
function layout() {
  const stop = (id) => el('button', { class: 'stop ' + id, 'aria-pressed': 'false', onclick: () => pick(id) }, el('span', {}, PLACES[id].name, el('small', {}, PLACES[id].elevation + ' m')), el('b', {}, '–'));
  Object.assign(ui, {
    top: stop('top'), cabin: stop('cabin'), verdict: el('section', { class: 'verdict', hidden: true }), now: el('div', { class: 'now' }), age: el('p', { class: 'small muted age' }),
    chart: el('div', { class: 'chart' }), readout: el('p', { class: 'readout' }), table: el('div', { class: 'table' }), days: el('ul', { class: 'rows days' }), light: el('div', { class: 'card light' }),
    cams: el('ul', { class: 'cams', tabindex: '0', 'aria-label': 'Webcam pictures' }), camMsg: el('p', { class: 'small muted' }, 'Getting the pictures…'), board: el('div'),
  });
  const link = (href, name, text, ic) => el('li', {}, el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, icon(ic, 24), el('span', { class: 'grow' }, el('b', {}, name), el('span', { class: 'small muted' }, text)), icon('external-link', 18)));
  ui.hoursBlock = el('section', { class: 'block', hidden: true }, el('h2', {}, 'Next 24 hours'), el('div', { class: 'card' }, ui.readout,
    el('p', { class: 'legend small' }, el('span', { class: 'key' }), 'Temperature', el('span', { class: 'key feels' }), 'Feels like', el('span', { class: 'key snow' }), 'Snow'), ui.chart,
    el('details', { class: 'more' }, el('summary', {}, 'Show as a table'), ui.table)));
  ui.daysBlock = el('section', { class: 'block', hidden: true }, el('h2', {}, 'Next 14 days'), el('div', {}, el('div', { class: 'days-head small muted', 'aria-hidden': 'true' }, el('span', {}, 'Low to high'), el('span', { class: 'end' }, 'Snow cm'), el('span', { class: 'end' }, 'Wind m/s')), ui.days));
  ui.lightBlock = el('section', { class: 'block', hidden: true }, el('h2', {}, 'Daylight'), ui.light);
  const camBlock = el('section', { class: 'block' }, el('h2', {}, 'Webcams'), ui.cams, ui.camMsg);
  root.append(el('h1', {}, 'Mountain'), ui.verdict,
    el('section', { class: 'card hill', 'aria-label': 'Weather now' }, el('div', { class: 'hill-map' }, scene(), ui.top, ui.cabin), ui.now),
    ui.hoursBlock, ui.daysBlock, ui.lightBlock, camBlock,
    el('section', { class: 'block' }, el('h2', {}, 'Lifts and slopes'), el('ul', { class: 'rows links' },
      link(LINKS.status, 'Open lifts and slopes', 'Official status from SkiStar', 'cable-car'), link(LINKS.map, 'Piste map 2026/27', 'Opens the picture at SkiStar', 'map'), link(LINKS.cams, 'All webcams', 'At SkiStar', 'camera'))),
    ui.board,
    el('p', { class: 'small muted' }, 'Weather data by ', el('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Open-Meteo.com'), ' (CC BY 4.0). "Feels like" is wind chill worked out from its temperature and wind.'));
  new IntersectionObserver((l) => { cams.seen = l.at(-1).isIntersecting; camTick(); }, { rootMargin: '300px' }).observe(camBlock);
  let width = 0;
  new ResizeObserver(() => { const w = ui.chart.clientWidth; if (w && w !== width) { width = w; if (data[place]) drawHours(); } }).observe(ui.chart);
}

export default {
  mount(node, c) {
    core = c; ({ el, icon } = c); root = node;
    place = core.local.get('mountain.place') === 'cabin' ? 'cabin' : 'top';
    layout(); drawNow(); setInterval(camTick, 10000);
    import('../ski.js').then((m) => { board = m.skiBoard(ui.board, core); if (last) board.update(last); })
      .catch((e) => { console.warn('Leaderboard did not load', e); ui.board.replaceChildren(el('p', { class: 'empty' }, 'The leaderboard could not load. Close the app and open it again.')); });
  },
  update(state) { last = state; load(); board?.update(state); },
  show() { load(); camTick(); },
};
