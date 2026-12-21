// Today: answers "what matters right now?". The week is drawn as one piste: lift up on 26 Dec, run down until 2 Jan.
// Two looks share this data: 'piste' shows the drawing below, 'live' shows the webcam picture from look.js.
// The sky uses piste colours with their usual meaning: blue normal, black night, red act now, green all good.

import { hero as liveHero, currentLook, onLook } from '../look.js';

/* ---------- clock ---------- */
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (s) => +new Date(s + '+01:00'); // the whole trip is in winter time
const T = {
  out: at('2026-12-26T00:00'), queue: at('2026-12-26T07:00'), ferry: at('2026-12-26T08:00'), land: at('2026-12-26T11:45'), checkin: at('2026-12-26T15:00'),
  ski: at('2026-12-27T00:00'), nye: at('2026-12-31T17:00'), midnight: at('2027-01-01T00:00'), nyeEnd: at('2027-01-01T04:00'),
  pack: at('2027-01-01T17:00'), ferryHome: at('2027-01-02T15:45'), bye: at('2027-01-03T00:00'),
};
const DAYS = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];

// For testing only: ?now=2026-12-29T18:00:00+01:00 on localhost starts the clock at that moment.
const skew = (() => {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return 0;
  const raw = /[?&]now=([^&]*)/.exec(location.search)?.[1]; // read by hand: URLSearchParams turns "+01:00" into a space
  const t = raw ? Date.parse(decodeURIComponent(raw)) : NaN;
  return Number.isNaN(t) ? 0 : t - Date.now();
})();
const now = () => Date.now() + skew;

/** Which part of the trip a moment belongs to. leaveOut and leaveHome come from the drive plan, when we have one. */
export function phaseAt(t, { leaveOut = null, leaveHome = null } = {}) {
  if (t < Math.min(T.out, leaveOut ?? Infinity)) return 'before';
  if (t < T.ski) return 'out';
  if (t >= T.nye && t < T.midnight) return 'nye';
  if (t >= T.midnight && t < T.nyeEnd) return 'newyear';
  if (t < T.pack) return 'mountain';
  if (t < (leaveHome ?? at('2027-01-02T06:00'))) return 'pack';
  if (t < T.bye) return 'home';
  return 'bye';
}

/* ---------- the piste map ---------- */
const FELL = 'M-900 262C-420 258 -90 246 0 200C72 163 122 44 212 40C300 36 338 132 424 168C540 216 760 236 1300 240V420H-900Z';
const RUN = 'M214 58C232 84 292 84 290 110C288 140 158 122 154 154C150 188 306 166 306 200C306 234 128 206 118 240C112 262 190 268 232 268';
const TREES = [[-8, 226], [6, 218], [18, 230], [34, 216], [44, 226], [346, 158], [358, 172], [372, 164], [384, 180], [366, 190], [396, 194], [344, 200], [380, 204], [408, 186], [354, 218], [394, 216], [18, 252], [36, 262], [56, 256], [-14, 256], [76, 264],
  [-60, 248], [-84, 252], [-120, 256], [-138, 250], [-200, 262], [-222, 258], [-290, 264], [-380, 262], [430, 200], [446, 212], [470, 206], [492, 222], [520, 216]];
const MAP = `<svg viewBox="0 0 400 290" role="img">
<path class="far" d="M-900 214C-600 190 -480 214 -330 176C-220 150 -160 190 -60 160C20 138 60 96 128 104C230 116 300 90 380 84C470 78 520 140 640 130C800 118 900 170 1300 150V420H-900Z"/>
<path class="fell" d="${FELL}"/>
<path class="shade" d="M212 40C300 36 338 132 424 168C540 216 760 236 1300 240V420H420C380 300 330 230 322 176C314 128 262 76 212 40Z"/>
<g class="contours">${[.84, .69, .55, .42, .3].map((k) => `<path d="${FELL.split('V420')[0]}" transform="translate(${212 - 212 * k} ${300 - 300 * k}) scale(${k})"/>`).join('')}</g>
<path class="piste green" d="M226 52C300 78 316 138 372 226S420 266 440 270"/><path class="piste black" d="M206 54C190 110 214 190 208 262"/>
<g class="trees">${TREES.map(([x, y]) => `<path d="M${x} ${y}l-6 13h12z"/>`).join('')}</g>
<g class="lift"><path d="M52 236L200 46"/>${[[82, 197.5], [118, 151.3], [156, 102.5]].map(([x, y]) => `<path d="M${x} ${y - 3}v19M${x - 5} ${y - 3}h10"/>`).join('')}</g>
<path class="run" d="${RUN}"/><path class="run ridden" pathLength="6" d="${RUN}"/>
<g class="house"><path class="wall" d="M296 258h30v20h-30z"/><path class="roof" d="M290 260l21-17 21 17z"/><path class="pane" d="M306 264h10v8h-10z"/></g>
<g class="plate" transform="translate(290 211)" style="display:none"><path class="post" d="M42 22v14"/><rect width="86" height="24" rx="5"/><text x="43" y="17"></text></g>
<g class="stops"></g><g class="gondola"><path d="M0-9v5"/><rect x="-9" y="-4" width="18" height="14" rx="4"/><path class="glass" d="M-5 0h10v4h-10z"/></g>
</svg>`;
const BURSTS = `<svg class="today-bursts" viewBox="0 0 400 220" aria-hidden="true">${[[362, 40, 30], [370, 190, 24], [306, 30, 17]].map(([x, y, r], b) => `<g style="--d:${b * .7}s">${Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6, c = Math.cos(a), s = Math.sin(a); return `<path pathLength="1" d="M${(x + c * r * .35).toFixed(1)} ${(y + s * r * .35).toFixed(1)}L${(x + c * r).toFixed(1)} ${(y + s * r).toFixed(1)}"/>`; }).join('')}</g>`).join('')}</svg>`;

/* ---------- section ---------- */
let core, el, icon, ui, timer = null, planner = null, weather = null, notify = null;
let plans = {}, live = {}, full = true, plansKey = '', wx = { top: null, cabin: null }, wxTried = false, wxAt = 0, notifyStatus = null;
const keys = {};
const load = (path) => import(path).catch((e) => { console.warn('Today: ' + path + ' is not available', e.message); return null; });
const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
/** Rebuild one part of the page only when what it shows has changed, so nothing flickers. */
function part(name, key, build) {
  const k = JSON.stringify(key ?? null);
  if (keys[name] === k) return;
  keys[name] = k;
  const kids = key == null ? [] : [build()].flat().filter(Boolean);
  ui[name].hidden = !kids.length; ui[name].replaceChildren(...kids);
}
const until = (ms) => core.fmt.mins(Math.max(0, Math.ceil(ms / MIN)));
const deg = (n) => String(Math.round(n)).replace('-', '\u2212') + '°';
const metres = (n) => Math.round(n).toLocaleString('en-GB') + ' m';
const names = (list) => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list.at(-1);
const go = (href, text, ...more) => el('a', { class: 'today-go', href }, el('span', {}, text), ...more, icon('chevron-right', 18));

/** The same choices the Drive page saves: range and start level per car, Clever or not, and chargers reported blocked in the last 6 hours. */
function readPlans() {
  if (!planner) return;
  const set = core.local.get('drive.set', {}) || {}, ids = Object.keys(planner.CARS), newest = {};
  for (const r of core.state.charging || []) if (Date.now() - new Date(r.at) < 6 * HOUR && !(newest[r.station]?.at > r.at)) newest[r.station] = r;
  const blocked = Object.values(newest).filter((r) => r.status === 'blocked').map((r) => r.station);
  const trips = { out: onTheRoad('out'), home: onTheRoad('home') }, preferClever = core.local.get('drive.clever', true), k = JSON.stringify([set, blocked, trips, preferClever]);
  if (k === plansKey) return;
  plansKey = k; full = true;
  for (const way of ['out', 'home']) {
    const cars = ids.map((id) => ({ id, range: set[id]?.range ?? planner.CARS[id].range, soc: set[id]?.[way] ?? 100 }));
    if (cars.some((c) => c.soc < 100)) full = false;
    const make = (o) => { try { const p = planner.plan(way, { cars, blocked, preferClever, ...o }); return p?.ok && p.leaveAt ? p : null; } catch (e) { console.warn('Today: no drive plan', e); return null; } };
    plans[way] = make({});
    const t = trips[way], left = t && cars.filter((c) => t.soc?.[c.id] != null).map((c) => ({ ...c, soc: t.soc[c.id] }));
    live[way] = left?.length ? make({ cars: left, blocked: [...blocked, ...(t.skip || [])], fromKm: t.km, at: new Date(t.at) }) : null;
  }
}
/** Position the Drive page saved while under way, unless it is old or a practice run. */
function onTheRoad(way) {
  const t = core.local.get('drive.trip.' + way);
  return t && t.km != null && !t.practice && Date.now() - t.saved < 14 * HOUR ? t : null;
}
const phase = () => phaseAt(now(), { leaveOut: plans.out ? +plans.out.leaveAt : null, leaveHome: plans.home ? +plans.home.leaveAt : null });

/** The hour of the forecast that covers this moment, or null. Never shows another day's weather as today's. */
function weatherNow(place) {
  const f = wx[place];
  if (!f) return null;
  const t = now();
  const near = [f.current, ...(f.hours || [])].filter(Boolean).map((h) => ({ h, off: Math.abs(+new Date(h.time) - t) })).sort((a, b) => a.off - b.off)[0];
  return near && near.off <= 90 * MIN && near.h.temp != null ? near.h : null;
}
async function readWeather() {
  if (!weather || Date.now() - wxAt < 10 * MIN) return;
  wxAt = Date.now();
  const got = await Promise.allSettled([weather.forecast('top'), weather.forecast('cabin')]);
  ['top', 'cabin'].forEach((p, i) => { if (got[i].status === 'fulfilled' && got[i].value) wx[p] = got[i].value; });
  if (got.some((g) => g.status === 'rejected')) wxAt -= 8 * MIN; // try again in two minutes
  wxTried = true; draw();
}

/* ---------- travel steps ---------- */
function steps(way) {
  const p = live[way] || plans[way], f = planner?.ROUTES?.[way]?.ferry, out = way === 'out';
  const s = [];
  const add = (t, title, note, end = null, est = true) => { if (t) s.push({ t: +new Date(t), end: end ? +new Date(end) : null, title, note, est }); };
  const departs = +new Date(f?.departs || (out ? T.ferry : T.ferryHome)), arrives = f?.arrives ? +new Date(f.arrives) : out ? T.land : null;
  if (p) {
    if (!live[way]) add(p.leaveAt, out ? 'Leave home' : 'Leave the cabin', 'Both cars together');
    for (const c of p.stops || []) add(c.arriveAt, 'Charge, for example at ' + c.station.name, core.fmt.mins(c.minutes) + ' stop', c.leaveAt);
  }
  add(f?.queueBy || p?.queueAt || (out ? T.queue : null), 'Be in the ferry queue', out ? 'Hirtshals' : 'Gothenburg', null, false);
  add(departs, 'Ferry sails', arrives ? 'Lands at ' + core.fmt.time(arrives) : '', arrives, false);
  if (arrives) add(arrives, out ? 'Drive to Trysil' : 'Drive home', '', null, false);
  if (p) add(p.arriveAt, out ? 'Arrive at the cabin' : 'Get home', out ? 'Key box code is on the Cabin page' : '');
  if (out && !p) add(T.checkin, 'Check-in opens', 'Key box code is on the Cabin page', null, false);
  return s.sort((a, b) => a.t - b.t);
}
/** What to do next: the step in progress if it has an end, otherwise the next one to come. */
const nextStep = (list, t) => list.findIndex((s) => (s.end ?? s.t) > t);

/* ---------- hero ---------- */
function heroText(ph, t) {
  const { fmt } = core;
  if (ph === 'before') {
    const left = T.queue - t, d = Math.floor(left / DAY), rest = left - d * DAY;
    const h = Math.floor(rest / HOUR), m = Math.floor(rest % HOUR / MIN);
    return { sky: 'blue', head: `${d ? 'Until' : 'Hours until'} the Hirtshals ferry queue`, big: d ? String(d) : `${h}:${String(m).padStart(2, '0')}`, unit: d ? (d === 1 ? 'day' : 'days') : '', sub: (d ? `and ${h} h ${m} min. ` : '') + 'Be there Sat 26 Dec at 07:00.' };
  }
  if (ph === 'out' || ph === 'home') {
    const list = steps(ph), i = nextStep(list, t), s = list[i], sky = ph === 'out' && t > T.queue + 2 * HOUR && t < T.checkin + 30 * MIN ? 'blue' : ph === 'home' && s && s.t <= T.ferryHome ? 'red' : 'night';
    if (!s) return { sky, head: ph === 'out' ? 'You made it' : 'Almost home', big: ph === 'out' ? 'Trysil' : 'Home', sub: ph === 'out' ? 'Unpack, eat, sleep. Skiing starts tomorrow.' : 'Drive safely.' };
    const going = s.t <= t;
    return { sky, head: going && s.title === 'Ferry sails' ? 'On the ferry until' : going ? s.title + ' until' : s.title, big: fmt.time(going ? s.end : s.t), sub: `${s.est ? 'Estimate. ' : ''}${going ? until(s.end - t) + ' left.' : 'In ' + until(s.t - t) + '.'}` };
  }
  if (ph === 'nye') {
    const left = Math.max(0, T.midnight - t), p2 = (n) => String(Math.floor(n)).padStart(2, '0');
    return { sky: 'night', head: 'Until midnight', big: `${Math.floor(left / HOUR)}:${p2(left % HOUR / MIN)}:${p2(left % MIN / 1000)}`, sub: 'Tonight: Beef Wellington.', small: true };
  }
  if (ph === 'newyear') return { sky: 'night', head: 'Happy New Year', big: '2027', sub: 'The mountain can wait until late morning.' };
  if (ph === 'pack') {
    const p = plans.home;
    if (!p) return { sky: 'red', head: 'The ferry leaves Gothenburg at', big: '15:45', sub: 'It is a long drive from the cabin. See the Drive page for when to leave.' };
    const same = core.fmt.iso(p.leaveAt) === core.fmt.iso(new Date(t));
    return { sky: 'red', head: same ? 'Leave the cabin today at' : 'Leave the cabin tomorrow at', big: fmt.time(p.leaveAt), sub: `In ${until(+p.leaveAt - t)}. The ferry from Gothenburg sails at 15:45.` };
  }
  if (ph === 'bye') return { sky: 'green', head: 'Thanks for a great week', big: 'Home', sub: 'Until the next mountain.' };
  const w = weatherNow('top'), day = DAYS.indexOf(fmt.iso(new Date(t))) + 1, hour = +fmt.time(new Date(t)).slice(0, 2) + new Date(t).getMinutes() / 60;
  const r = { sky: hour >= 9 && hour < 15.5 ? 'blue' : 'night', head: fmt.day(new Date(t)) + ', at the top' };
  if (!w) return { ...r, head: fmt.day(new Date(t)), big: 'Day ' + day, sub: wxTried || !weather ? 'The weather could not be fetched.' : 'Fetching the weather…' };
  const d = weather.describe(w.code) || {};
  const wind = w.wind == null ? '' : ` Wind ${Math.round(w.wind)} m/s.`;
  return { ...r, big: deg(w.temp), sub: `${d.text || ''}${d.text ? '. ' : ''}${w.feels == null ? '' : `Feels like ${deg(w.feels)}.`}${wind}${wx.top.stale ? ` Forecast from ${fmt.ago(wx.top.fetchedAt)}.` : ''}`, icon: d.icon };
}
/** The live picture only takes digits as its big text, so words get a number instead. */
function liveText(ph, t, h) {
  const day = DAYS.indexOf(core.fmt.iso(new Date(t))) + 1, w = weatherNow('cabin');
  if (ph === 'before') return { label: !h.unit ? h.head : `${h.unit === 'day' ? 'Day' : 'Days'} until the Hirtshals ferry queue`, big: h.big, sub: h.sub };
  if (ph === 'bye') return { label: h.head, big: '8', sub: 'days, one mountain. Until the next one.' };
  if (h.big.startsWith('Day')) return { label: h.head, big: String(day), sub: `Day ${day} of 8. ${h.sub}` };
  if (/[a-z]/i.test(h.big)) return { label: h.head, big: w ? deg(w.temp) : '', sub: (w ? 'At the cabin now. ' : '') + h.sub };
  return { label: h.head, big: h.big, sub: h.sub };
}
function drawLive(ph, t, h) {
  const d = liveText(ph, t, h), k = JSON.stringify(d);
  if (keys.live !== k) { keys.live = k; ui.live.set(d); }
}
function drawHero(ph, t) {
  const h = heroText(ph, t), { hero } = ui;
  if (currentLook() === 'live') return drawLive(ph, t, h);
  if (hero.dataset.sky !== h.sky) hero.dataset.sky = h.sky;
  hero.classList.toggle('long', !!h.small);
  setText(ui.head, h.head); setText(ui.big, h.big); setText(ui.unit, h.unit || ''); setText(ui.sub, h.sub);
  ui.unit.hidden = !h.unit;
  part('sign', h.icon ? { i: h.icon } : null, () => icon(h.icon, 60));
  part('bursts', ph === 'nye' || ph === 'newyear' ? 1 : null, () => { const d = el('div'); d.innerHTML = BURSTS; return d.firstChild; });

  // Where we are on the map: 0 is the lift on 26 Dec, 1 to 7 are the stops down the run.
  const day = ph === 'before' ? -1 : ph === 'bye' ? 8 : DAYS.indexOf(core.fmt.iso(new Date(t)));
  if (ui.day !== day) {
    ui.day = day;
    ui.ridden.style.strokeDashoffset = String(6 - Math.max(0, Math.min(6, day - 1)));
    ui.ridden.style.opacity = day > 1 ? 1 : 0;
    ui.discs.forEach((d, i) => { d.setAttribute('class', 'stop' + (i === day ? ' here' : i < day ? ' past' : '')); });
    ui.svg.setAttribute('aria-label', day < 0 ? 'Map of the week as a ski run. The trip has not started.' : day > 7 ? 'Map of the week as a ski run, all done.' : `Map of the week as a ski run. Today is day ${day + 1} of 8.`);
  }
  let lift = 0;
  if (ph === 'out') { const a = +(plans.out?.leaveAt || T.out), b = +(plans.out?.arriveAt || at('2026-12-26T19:00')); lift = Math.max(0, Math.min(1, (t - a) / (b - a))); } else if (ph !== 'before') lift = 1;
  const spot = `translate(${(66 + lift * 128).toFixed(1)}px, ${(218 - lift * 164.3 + 10).toFixed(1)}px)`;
  if (ui.gondola.style.transform !== spot) ui.gondola.style.transform = spot;
  const c = ['mountain', 'nye', 'newyear', 'pack'].includes(ph) ? weatherNow('cabin') : null;
  ui.plate.style.display = c ? '' : 'none';
  if (c) setText(ui.plateText, 'Cabin ' + deg(c.temp));
}

/* ---------- parts below the hero ---------- */
const ASK = { lunch: 'Lunch', drinks: 'Drinks', lastrun: 'Last run', home: 'Heading home', charger: 'Charger blocked', custom: 'Meet up' };
function drawPings(s) {
  // Pings use the real clock, not the test clock: they are live messages.
  const read = core.local.get('today.read', []);
  const open = (s.pings || []).filter((p) => !read.includes(p.id) && p.sender !== s.me && (p.targets || []).includes(s.me) && Date.now() - new Date(p.created_at) < 3 * HOUR && !(p.replies || []).some((r) => r.person === s.me));
  part('pings', open.length ? open.map((p) => [p, core.fmt.ago(p.created_at)]) : null, () => open.map((p) => {
    const what = ASK[p.kind] || 'Meet up';
    const answer = (a, said) => async (e) => {
      const all = e.currentTarget.parentNode.querySelectorAll('button'); all.forEach((b) => { b.disabled = true; });
      try { await core.push('reply', { ping_id: p.id, answer: a }); core.toast(said); } catch (x) { core.oops(x); all.forEach((b) => { b.disabled = false; }); }
    };
    return el('article', { class: 'today-ping' },
      el('a', { class: 'today-ping-what', href: '#crew/' + p.id }, el('span', { class: 'grow' },
        el('strong', {}, `${what}${p.place ? (p.kind === 'home' ? ' to ' : ' at ') + p.place : ''}${p.at_time ? ', ' + p.at_time : ''}`), el('span', {}, `${p.sender}, ${core.fmt.ago(p.created_at)}${p.note ? '. ' + p.note : ''}`)), icon('chevron-right', 22)),
      p.kind === 'charger' ? el('div', { class: 'today-answers one' }, el('button', { onclick: () => { core.local.set('today.read', [...core.local.get('today.read', []), p.id].slice(-40)); draw(); } }, 'Got it')) // news, not an invitation
        : el('div', { class: 'today-answers' },
        el('button', { onclick: answer('coming', `${p.sender} can see you are on your way.`) }, 'On my way'),
        el('button', { onclick: answer('ten', `${p.sender} can see you need 10 minutes.`) }, '10 minutes'),
        el('button', { onclick: answer('no', `${p.sender} can see you can't make it.`) }, 'Can\'t make it')));
  }));
}

function drawRoute(ph, t) {
  const way = ph === 'out' ? 'out' : ph === 'home' || ph === 'pack' ? 'home' : null;
  if (!way) return part('route', null);
  const list = steps(way), i = nextStep(list, t), p = live[way] || plans[way];
  part('route', [way, i, list, p?.warnings, full], () => [
    el('div', { class: 'block-head' }, el('h2', {}, way === 'out' ? 'The way up' : 'The way home'), go('#drive', 'Open Drive')),
    p?.spareMin != null && p.spareMin < 15 && p.warnings?.[0] ? el('div', { class: 'notice warn' }, icon('triangle-alert'), el('strong', { class: 'grow' }, p.warnings[0])) : null,
    el('ol', { class: 'today-route' }, list.map((s, n) => el('li', { class: i < 0 || n < i ? 'past' : n === i ? 'here' : '', 'aria-current': n === i ? 'step' : null },
      el('span', { class: 'num today-time' }, core.fmt.time(s.t)), el('span', { class: 'today-dot' }), el('span', { class: 'grow' }, el('strong', {}, s.title), s.note ? el('span', { class: 'muted' }, s.note) : null)))),
    p ? el('p', { class: 'muted small' }, live[way] ? 'Driving and charging times are estimates from the last position saved on the Drive page.' : `Driving and charging times are estimates with ${full ? 'both cars at 100% when we leave' : 'the battery levels set on the Drive page'}.`) : el('p', { class: 'muted small' }, 'The drive plan is not ready, so leave and charge times are missing. Check the Drive page.'),
  ]);
}

function drawLeave(ph) {
  if (ph !== 'before') return part('leave', null);
  const p = plans.out;
  part('leave', p ? [p.leaveAt, p.stops?.length, p.driveMin, p.spareMin] : { none: !!planner }, () => el('a', { class: 'today-sign', href: '#drive' },
    p ? [el('span', { class: 'grow' }, el('span', { class: 'today-sign-top' }, 'Leave home'), el('strong', { class: 'num' }, core.fmt.time(p.leaveAt)), el('span', {}, `${core.fmt.day(p.leaveAt)}. Estimate, ${p.stops.length ? `with ${p.stops.length} charging ${p.stops.length === 1 ? 'stop' : 'stops'} on the way up` : 'no charging needed'}.`))]
      : el('span', { class: 'grow' }, el('span', { class: 'today-sign-top' }, 'The drive'), el('span', {}, 'Open Drive to see when to leave.')), icon('chevron-right', 26)));
}

function drawPack(s, ph) {
  if (ph === 'before') {
    const mine = (s.bring || []).filter((b) => b.person === s.me), left = mine.filter((b) => !b.done);
    return part('pack', [mine], () => [
      el('div', { class: 'block-head' }, el('h2', {}, left.length ? `${left.length} ${left.length === 1 ? 'thing' : 'things'} left to pack` : mine.length ? 'You are packed' : 'What are you bringing?'), go('#cabin', 'Full list')),
      left.length ? el('ul', { class: 'rows' }, left.map((b) => el('li', {}, el('label', { class: 'today-tick' }, el('input', { type: 'checkbox', class: 'check', onchange: async (e) => {
        const box = e.currentTarget; box.disabled = true;
        try { await core.act('bring.toggle', { id: b.id, done: true }); } catch (x) { core.oops(x); box.checked = false; box.disabled = false; }
      } }), el('span', { class: 'grow' }, b.item))))) : el('p', { class: 'muted' }, mine.length ? 'Everything on your list is ticked off.' : 'Nothing on your list yet. Add what you bring on the Cabin page.'),
    ]);
  }
  if (ph === 'pack') {
    const out = s.cabin?.find((c) => c.key === 'checkout')?.value;
    return part('pack', [out], () => [el('h2', {}, 'Before you sleep'), el('ul', { class: 'today-list' },
      el('li', {}, 'Pack bags and skis into the cars tonight.'), el('li', {}, 'Plug both cars in, so they start at 100%.'), el('li', {}, 'Clean the kitchen and empty the bins.'), out ? el('li', {}, el('strong', {}, 'Check-out: '), out) : null), go('#cabin', 'Cabin details')]);
  }
  part('pack', null);
}

const isMine = (who, me) => /^everyone$/i.test(String(who).trim()) || String(who).split(/,|&|\band\b/).some((n) => n.trim() === me);
function drawDuties(s, ph, t) {
  if (!['out', 'mountain', 'nye', 'pack'].includes(ph)) return part('duties', null);
  const days = [t, t + DAY].map((x) => core.fmt.iso(new Date(x))).map((d) => s.duties?.find((x) => x.day === d));
  const show = days.map((d, i) => d && { ...d, when: i ? 'Tomorrow' : 'Today' }).filter(Boolean);
  const [a] = days, cook = a && isMine(a.cooks, s.me), clean = a && isMine(a.cleaners, s.me);
  const head = cook && clean ? 'Everyone cooks and cleans' : cook ? 'You cook today' : clean ? 'You clean today' : 'You are off today';
  part('duties', show.length ? [show, s.me] : null, () => [
    el('div', { class: 'block-head' }, el('h2', {}, cook && clean && !/^everyone$/i.test(a.cooks) ? 'You cook and clean today' : a ? head : 'Tomorrow'), go('#cabin', 'All days')),
    el('div', { class: 'today-duties' }, show.map((d) => el('section', {}, el('h3', {}, d.when, d.note ? el('span', { class: 'muted' }, d.note) : null),
      [['utensils', 'Cooking', d.cooks], ['house', 'Cleaning', d.cleaners]].map(([ic, what, who]) => el('p', { class: 'today-duty' + (isMine(who, s.me) ? ' me' : '') }, icon(ic, 20), el('span', { class: 'grow' }, el('span', { class: 'small' }, what), el('strong', {}, who || 'Nobody yet'))))))),
  ]);
}

function board(s) {
  const sum = {};
  for (const x of s.stats || []) { const b = sum[x.team] ||= { team: x.team, vertical: 0, runs: 0, top: 0 }; b.vertical += +x.vertical || 0; b.runs += +x.runs || 0; b.top = Math.max(b.top, +x.top_speed || 0); }
  return Object.values(sum).sort((a, b) => b.vertical - a.vertical);
}
function drawLeader(s, ph) {
  if (!['mountain', 'nye', 'newyear', 'pack'].includes(ph)) return part('leader', null);
  const b = board(s).filter((x) => x.vertical > 0), team = s.people.find((p) => p.name === s.me)?.team, mine = b.findIndex((x) => x.team === team);
  part('leader', [b.slice(0, 3), mine, b[mine]?.vertical], () => {
    if (!b.length) return [el('h2', {}, 'No ski metres yet'), el('p', { class: 'muted' }, 'Add your first day on the Mountain page and take the lead.'), go('#mountain', 'Add your day')];
    const many = b[0].team.includes('&'), gap = mine > 0 ? b[0].vertical - b[mine].vertical : 0;
    return [el('div', { class: 'block-head' }, el('h2', {}, b[0].team === team ? 'You are in the lead' : `${b[0].team} ${many ? 'lead' : 'leads'}`), go('#mountain', 'Ski board')),
      el('ol', { class: 'today-race' }, b.slice(0, 3).map((x) => el('li', { class: x.team === team ? 'me' : '' }, el('span', {}, x.team), el('strong', { class: 'num' }, metres(x.vertical)), el('i', { style: { '--w': x.vertical / b[0].vertical } })))),
      gap ? el('p', { class: 'muted' }, `You need ${metres(gap)} more downhill to catch up.`) : null];
  });
}
function drawOutOf(s, ph) {
  const items = (s.outof || []).filter((o) => !o.done);
  part('outof', items.length && ['mountain', 'nye', 'newyear'].includes(ph) ? items : null, () => [el('div', { class: 'block-head' }, el('h2', {}, 'We have run out of'), go('#cabin', 'Shopping')), el('p', { class: 'today-out' }, names(items.map((o) => o.item)))]);
}
function drawTotals(s, ph) {
  if (ph !== 'bye') return part('totals', null);
  const b = board(s), v = b.reduce((n, x) => n + x.vertical, 0), runs = b.reduce((n, x) => n + x.runs, 0), fast = [...b].sort((x, y) => y.top - x.top)[0];
  part('totals', [b], () => b.length ? [el('h2', {}, 'What we did'), el('p', { class: 'today-total' }, 'Together we skied ', el('strong', {}, metres(v)), ` downhill in ${runs} runs. That is Trysilfjellet, sea to summit, ${Math.max(1, Math.round(v / 1132))} times.`),
    el('p', { class: 'today-total' }, el('strong', {}, b[0].team), ` skied the most, with ${metres(b[0].vertical)}.`, fast.top ? [' Top speed goes to ', el('strong', {}, fast.team), ` at ${fast.top} km/h.`] : ''), go('#mountain', 'See the final ski board')]
    : [el('h2', {}, 'What we did'), el('p', { class: 'today-total' }, 'Seven friends, Aksel, two cars and one mountain.')]);
}
function drawFixed(s, ph) {
  part('gather', ph === 'bye' ? null : 1, () => el('a', { class: 'btn wide today-gather', href: '#crew' }, icon('bell-ring', 22), 'Gather everyone'));
  part('games', 1, () => el('a', { class: 'today-games', href: '#games' }, icon('gamepad-2', 32), el('span', { class: 'grow' }, el('strong', {}, 'Games'), el('span', { class: 'muted' }, 'For the car, the ferry and the sofa')), icon('chevron-right', 22)));
  const need = notifyStatus === 'off' || notifyStatus === 'needs-install', seen = core.local.get('today.hint');
  part('notify', need && ph !== 'bye' ? [notifyStatus, seen] : null, () => seen ? el('a', { class: 'today-quiet', href: '#crew' }, icon('bell-off', 20), el('span', { class: 'grow' }, 'Notifications are off'), el('strong', {}, 'Turn on'))
    : el('div', { class: 'today-hint' }, el('h2', {}, 'Don\'t miss lunch'), el('p', {}, notifyStatus === 'needs-install' ? 'Add this page to your home screen, then turn on notifications. Your phone will tell you when someone wants to gather.' : 'Turn on notifications and your phone will tell you when someone wants to gather.'),
      el('div', { class: 'today-hint-do' }, el('a', { class: 'btn', href: '#crew' }, 'Set it up'), el('button', { class: 'btn quiet', onclick: () => { core.local.set('today.hint', 1); draw(); } }, 'Not now'))));
}

// Most useful first, for each part of the trip.
const ORDER = {
  before: ['leave', 'notify', 'pack', 'games', 'gather'], out: ['route', 'notify', 'gather', 'games', 'duties'], pack: ['route', 'pack', 'gather', 'notify', 'duties', 'leader', 'games'],
  home: ['route', 'gather', 'notify', 'games'], bye: ['totals', 'games'], rest: ['gather', 'duties', 'notify', 'leader', 'outof', 'games'],
};
function draw() {
  const s = core.state;
  if (!s || !ui) return;
  readPlans();
  const t = now(), ph = phase();
  if (ui.phase !== ph) {
    ui.phase = ph; ui.root.dataset.phase = ph;
    const order = ORDER[ph] || ORDER.rest, all = ['leave', 'route', 'pack', 'duties', 'leader', 'outof', 'totals', 'gather', 'games', 'notify'];
    ui.body.append(...[...order, ...all.filter((n) => !order.includes(n))].map((n) => ui[n]));
  }
  drawPings(s); drawHero(ph, t); drawLeave(ph); drawRoute(ph, t); drawPack(s, ph); drawDuties(s, ph, t); drawLeader(s, ph); drawOutOf(s, ph); drawTotals(s, ph); drawFixed(s, ph);
}
function tick() {
  if (document.hidden || !core.state) return;
  if (phase() !== ui.phase) draw(); else drawHero(ui.phase, now());
}
const readNotify = async () => { try { notifyStatus = await notify?.status(); } catch { notifyStatus = null; } };

export default {
  mount(root, c) {
    core = c; ({ el, icon } = c);
    const box = (cls = 'block') => el('section', { class: cls, hidden: true });
    ui = { root, pings: box('today-pings'), head: el('h1', { class: 'today-head' }), big: el('span', { class: 'today-big num' }), unit: el('span', { class: 'today-unit' }), sub: el('p', { class: 'today-sub' }), sign: el('span', { class: 'today-wx', hidden: true }), bursts: el('div', { class: 'today-sky', hidden: true }), map: el('div', { class: 'today-map' }), body: el('div', { class: 'today-body' }) };
    for (const n of ['leave', 'route', 'pack', 'duties', 'leader', 'outof', 'totals', 'gather', 'games', 'notify']) ui[n] = box();
    const top = el('div');
    ui.live = liveHero(top, c);
    onLook(draw);
    ui.map.innerHTML = MAP; // fixed drawing, no user text
    ui.hero = el('header', { class: 'today-hero' }, ui.bursts, el('div', { class: 'today-text' }, ui.head, el('p', { class: 'today-figure' }, ui.big, ui.unit, ui.sign), ui.sub), ui.map);
    root.append(top, ui.pings, ui.hero, ui.body);
    const $ = (q) => ui.map.querySelector(q);
    ui.svg = $('svg'); ui.ridden = $('.ridden'); ui.gondola = $('.gondola'); ui.plate = $('.plate'); ui.plateText = $('.plate text');
    const run = $('.run'), len = run.getTotalLength();
    $('.stops').innerHTML = DAYS.map((d, i) => { const p = i ? run.getPointAtLength(len * (i - 1) / 6) : { x: 52, y: 240 }; return `<g transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})"><g class="stop"><circle class="ring" r="12"/><circle class="disc" r="12"/><text y="4.6">${+d.slice(8)}</text></g></g>`; }).join('');
    ui.discs = [...ui.map.querySelectorAll('.stop')];
    load('../planner.js').then((m) => { planner = m; draw(); });
    load('../weather.js').then((m) => { weather = m; if (m) readWeather(); else { wxTried = true; draw(); } });
    load('../notify.js').then(async (m) => { notify = m; await readNotify(); draw(); });
  },
  update() { draw(); readWeather(); },
  show() { ui.live.show(); clearInterval(timer); timer = setInterval(tick, 1000); draw(); readWeather(); readNotify().then(draw); },
  hide() { ui.live.hide(); clearInterval(timer); timer = null; },
};
