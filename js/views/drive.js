// Drive: when to leave, where to charge, and a new plan when a charger is blocked.
import { CARS, ROUTES, plan, nextChargers, bestChargers } from '../planner.js';

let core, el, icon, ui, wx = null, model = null, dir, picked = false, planSig = '', noteSig = '', wxKey = '', wxAt = 0, wxAlerts = [];
const MIN = 6e4, HOUR = 36e5;
const IDS = Object.keys(CARS);
const HOME_FROM = new Date('2027-01-01T17:00:00+01:00');
const REASONS = [['queue', 'Long queue'], ['broken', 'Broken'], ['reach', "Can't reach it"]];
const SNOW = [71, 73, 75, 77, 85, 86];

/* ---------- route geometry ---------- */
const route = () => ROUTES[dir];
const stationOf = (id, d = dir) => ROUTES[d].stations.find((s) => s.id === id);
const flat = (a, b) => { const k = Math.cos((a[0] * Math.PI) / 180); return [(b[1] - a[1]) * k * 111.32, (b[0] - a[0]) * 111.32]; };
/** Nearest point on the route: { km, off } where off is the distance from the road in km. */
function snap(lat, lng) {
  let best = { off: Infinity, km: 0 };
  for (const g of route().segments) {
    const lens = g.line.slice(1).map((p, i) => Math.hypot(...flat(g.line[i], p)));
    const total = lens.reduce((a, b) => a + b, 0) || 1;
    let run = 0;
    lens.forEach((len, i) => {
      const [ax, ay] = flat(g.line[i], g.line[i + 1]), [px, py] = flat(g.line[i], [lat, lng]);
      const t = len ? Math.max(0, Math.min(1, (px * ax + py * ay) / (len * len))) : 0;
      const off = Math.hypot(px - t * ax, py - t * ay);
      if (off < best.off) best = { off, km: g.kmStart + ((run + t * len) / total) * (g.kmEnd - g.kmStart) };
      run += len;
    });
  }
  const f = route().ferry.km; // the ports share one kilometre mark, so keep "after the ferry" just past it
  if (Math.abs(best.km - f) < 0.2) { const l = landing(), p = port(); if (Math.hypot(...flat([lat, lng], l)) < Math.hypot(...flat([lat, lng], p))) best.km = f + 0.1; }
  return best;
}
const port = () => { const g = route().segments.filter((s) => s.kmEnd <= route().ferry.km + 0.01).pop(); return g ? g.line[g.line.length - 1] : route().segments[0].line[0]; };
const landing = () => { const g = route().segments.find((s) => s.kmStart >= route().ferry.km - 0.01); return g ? g.line[0] : port(); };
const lastPoint = () => { const s = route().segments; const l = s[s.length - 1].line; return l[l.length - 1]; };

/** Kilometre mark of a charger. Ones right by the arrival harbour count as after the ferry. */
const posKm = (s) => { const f = route().ferry.km; return s.km === f && Math.hypot(...flat([s.lat, s.lng], landing())) < Math.hypot(...flat([s.lat, s.lng], port())) ? f + 0.1 : s.km; };

/* ---------- reading a plan ---------- */
const pastFerry = (km) => km > route().ferry.km + 0.01;
/** When the cars roll off the boat (20 minutes after landing, later if the booked boat is missed). */
function ashore(p) { const f = route().ferry, land = +new Date(f.arrives) + 20 * MIN; return p.queueAt > new Date(f.departs) ? +p.queueAt + land - new Date(f.queueBy) : land; }
function marks(p, from = 0) {
  const f = route().ferry, out = [{ km: from, t: +p.leaveAt }];
  const stops = p.stops.map((s) => ({ km: posKm(s.station), a: +s.arriveAt, b: +s.leaveAt }));
  if (!pastFerry(from) && p.queueAt) stops.push({ km: f.km, a: +p.queueAt, b: ashore(p) });
  stops.sort((x, y) => x.km - y.km || x.a - y.a).forEach((s) => out.push({ km: s.km, t: s.a }, { km: s.km, t: s.b }));
  out.push({ km: route().km, t: +p.arriveAt });
  return out;
}
/** When the plan reaches a place, and the reverse. */
function timeAt(p, km, from = 0) {
  const m = marks(p, from), i = m.findIndex((x) => x.km >= km);
  if (i <= 0) return new Date(m[i < 0 ? m.length - 1 : 0].t);
  const a = m[i - 1], b = m[i];
  return new Date(b.km === a.km ? b.t : a.t + ((km - a.km) / (b.km - a.km)) * (b.t - a.t));
}
function kmAt(p, t, from = 0) {
  const m = marks(p, from), i = m.findIndex((x) => x.t >= t);
  if (i < 0) return route().km;
  if (i === 0) return m[0].km;
  const a = m[i - 1], b = m[i];
  return b.t === a.t ? b.km : a.km + ((t - a.t) / (b.t - a.t)) * (b.km - a.km);
}
function socAt(p, id, km, start, from = 0) {
  let k0 = from, s0 = start;
  for (const s of p.stops) {
    const c = s.cars[id];
    if (!c) continue;
    if (s.station.km > km) return Math.round(s0 + ((km - k0) / Math.max(1, s.station.km - k0)) * (c.from - s0));
    k0 = s.station.km; s0 = c.to;
  }
  const e = p.end?.[id] ?? s0;
  return Math.round(s0 + ((km - k0) / Math.max(1, route().km - k0)) * (e - s0));
}

/* ---------- saved choices ---------- */
const choice = () => core.local.get('drive.cars', 'both');
const saved = () => core.local.get('drive.set', {});
function cars() {
  const s = saved(), c = choice();
  return IDS.filter((id) => c === 'both' || c === id).map((id) => ({ id, range: s[id]?.range ?? CARS[id].range, soc: s[id]?.[dir] ?? 100 }));
}
function saveCar(id, key, v) { const s = saved(); s[id] = { ...s[id], [key]: v }; core.local.set('drive.set', s); }
const getTrip = () => core.local.get('drive.trip.' + dir);
const setTrip = (t) => (t ? core.local.set('drive.trip.' + dir, { ...t, saved: Date.now() }) : core.local.del('drive.trip.' + dir));
const mine = () => core.local.get('drive.mine', []);
/** Newest report per charger, last 6 hours, including ones this phone could not send yet. */
function reports() {
  const m = {}, limit = Date.now() - 6 * HOUR;
  for (const r of [...(core.state?.charging || []), ...mine()]) {
    const t = +new Date(r.at);
    if (t > limit && (!m[r.station] || t > m[r.station].t)) m[r.station] = { ...r, t };
  }
  return m;
}
const blockedIds = () => Object.values(reports()).filter((r) => r.status === 'blocked').map((r) => r.station);

const preferClever = () => core.local.get('drive.clever', true);

/* ---------- planning ---------- */
const makePlan = (d, opts) => plan(d, { ...opts, preferClever: preferClever() });
/** Plan, and if someone picked a charger, make the plan stop there by ruling out the stops it would rather use. */
function solve(opts, via, first) {
  const best = makePlan(dir, opts);
  const want = via && stationOf(via);
  if (!want || opts.blocked.includes(via)) return best;
  let p = best; const blocked = [...opts.blocked];
  for (let i = 0; i < 20 && p.ok && p.stops.length; i++) {
    const hit = p.stops.findIndex((s) => s.station.id === via);
    if (hit === 0 || (hit > 0 && !first)) return p;
    const bad = first ? p.stops[0] : [...p.stops].sort((a, b) => Math.abs(a.station.km - want.km) - Math.abs(b.station.km - want.km))[0];
    blocked.push(bad.station.id);
    p = makePlan(dir, { ...opts, blocked });
  }
  return { ...best, viaFailed: true };
}
function travelling(base) {
  const now = Date.now(), f = route().ferry;
  const a = base.ok ? +base.leaveAt - 2 * HOUR : new Date(f.departs) - 14 * HOUR;
  const b = base.ok ? +base.arriveAt + 8 * HOUR : +new Date(f.arrives) + 14 * HOUR;
  return now > a && now < b;
}
/** The moment to plan from at a place: now on the day, otherwise the planned time there. Never before the ferry lands. */
function clock(m, km) {
  let t = m.travel ? Date.now() : +timeAt(m.plan.ok ? m.plan : m.base, km, m.plan.ok ? m.from : 0);
  if (pastFerry(km)) t = Math.max(t, +new Date(route().ferry.arrives) + 20 * MIN);
  return new Date(t);
}
function build() {
  let trip = getTrip();
  const list = cars(), hit = blockedIds();
  const base = makePlan(dir, { cars: list, blocked: hit });
  const travel = travelling(base);
  // A saved position is only good for a while, and a practice run must never hide the real leaving time.
  if (trip?.km != null && (Date.now() - trip.saved > 14 * HOUR || (trip.practice && (travel || Date.now() - trip.saved > HOUR)))) { setTrip(null); trip = null; }
  const blocked = [...new Set([...hit, ...(trip?.skip || [])])];
  const on = trip?.km != null;
  const now = on ? list.map((c) => ({ ...c, soc: trip.soc[c.id] ?? c.soc })) : list;
  const opts = on ? { cars: now, blocked, fromKm: trip.km, at: new Date(trip.at) } : { cars: list, blocked };
  return { list: now, start: list, blocked, base, travel, trip, on, from: on ? trip.km : 0, plan: solve(opts, trip?.via, on) };
}

/* ---------- small pieces ---------- */
const T = (d) => core.fmt.time(d);
const nav = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
const navBtn = (lat, lng, text = 'Navigate', cls = '') => el('a', { class: 'btn ' + cls, href: nav(lat, lng), target: '_blank', rel: 'noopener', 'aria-label': text + ' in Google Maps' }, icon('navigation'), text);
const carName = (id) => CARS[id].name.replace(/^(Volvo|VW|Volkswagen)\s+/, '');
const warn = (...kids) => el('div', { class: 'notice warn' }, icon('triangle-alert'), el('div', { class: 'grow' }, ...kids));
const priceText = (s) => (s.price == null ? 'Price unknown' : `${[].concat(s.price).map((n) => n.toFixed(2)).join(' to ')} ${s.currency || ''} per kWh`);
const cleverMark = (s) => s.clever === true && el('span', { class: 'drive-clever' }, icon('check', 16), 'Works with Clever');
const facts = (s) => [s.operator, s.kw && s.kw + ' kW', s.plugs && (typeof s.plugs === 'number' ? s.plugs + ' plugs' : Array.isArray(s.plugs) ? s.plugs.join(', ') : s.plugs)].filter(Boolean).join(' · ');
const tightText = (p) => (p.spareMin != null && p.spareMin < 15 ? p.warnings.find((w) => /ferry/.test(w)) || p.warnings[0] : null);
function ferryLine(p, from) {
  if (pastFerry(from) || p.spareMin == null) return null;
  if (tightText(p)) return warn(el('b', {}, tightText(p)));
  return el('p', { class: 'drive-verdict' }, icon('check'), el('span', {}, `In time for the ferry: at the queue ${core.fmt.mins(p.spareMin)} before it closes at ${T(route().ferry.queueBy)}.`));
}
/** Battery level picker: big steps for gloves, or type the exact number. */
function battery(id, value, change, max = 100, unit = '%', step = 5, label = carName(id)) {
  let v = value;
  const input = el('input', { class: 'drive-num num', type: 'text', inputmode: 'numeric', maxlength: '3', value: String(v), 'aria-label': `${label} ${unit === '%' ? 'battery percent' : 'range in km'}` });
  const low = unit === '%' ? 1 : 100;
  const put = (n) => { v = Math.max(low, Math.min(max, n)); input.value = v; change(v); };
  const b = (d, t) => el('button', { type: 'button', class: 'drive-step', 'aria-label': `${label} ${d > 0 ? 'up' : 'down'} ${step}`, onclick: () => put(d > 0 ? Math.floor(v / step) * step + step : Math.ceil(v / step) * step - step) }, t);
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', () => put(parseInt(input.value, 10) || v));
  return el('div', { class: 'drive-batt' }, el('span', { class: 'grow' }, label), b(-1, '−'), el('span', { class: 'drive-numbox' }, input, el('span', {}, unit)), b(1, '+'));
}
const bar = (from, to) => el('span', { class: 'drive-bar', 'aria-hidden': 'true' }, el('i', { style: { '--a': Math.max(0, from) + '%', '--b': Math.max(from, to ?? from) + '%' }, class: from < 15 ? 'low' : '' }));
const socRow = (id, from, to) => el('div', { class: 'drive-soc' }, el('span', { class: 'drive-car' }, carName(id)), bar(from, to), el('span', { class: 'num' }, to == null ? Math.round(from) + '%' : `${Math.round(from)} to ${Math.round(to)}%`));

/* ---------- the plan on screen ---------- */
function nodes(m) {
  const { plan: p, from } = m, r = route(), f = r.ferry, list = [];
  p.stops.forEach((s) => list.push({ type: 'charge', km: s.station.km, a: s.arriveAt, b: s.leaveAt, stop: s }));
  if (!pastFerry(from) && p.queueAt) list.push({ type: 'ferry', km: f.km, a: p.queueAt, b: new Date(ashore(p)) });
  list.sort((x, y) => x.km - y.km || x.a - y.a);
  let n = 0; list.forEach((x) => { if (x.type === 'charge') x.n = ++n; });
  list.push({ type: 'end', km: r.km, a: p.arriveAt, b: p.arriveAt });
  return list;
}
function sign(m, all, upcoming) {
  const { plan: p, on, trip } = m, r = route();
  const moving = on || (m.travel && Date.now() > p.leaveAt);
  // Only a charger they chose themselves is shown as a stop. The rest is a guess and lives in the rough guide.
  const list = all.filter((x) => x.type !== 'charge' || x.stop.station.id === trip?.via);
  const next = list.find((x) => all.indexOf(x) >= all.indexOf(upcoming));
  const busy = moving && next && next.type !== 'end' && !trip?.practice && next.a < Date.now(); // the plan says we are there now
  const head = busy
    ? [el('p', {}, next.type === 'charge' ? 'Charge until' : 'On the ferry until'), el('p', { class: 'drive-big num' }, T(next.type === 'charge' ? next.b : r.ferry.arrives)), el('p', {}, next.type === 'charge' ? next.stop.station.name : r.ferry.name)]
    : moving && next
    ? [el('p', {}, next.type === 'charge' ? 'Charging at' : next.type === 'ferry' ? 'Next: ferry queue' : 'Next: ' + r.to), el('p', { class: 'drive-big num' }, T(next.a)), el('p', {}, next.type === 'charge' ? next.stop.station.name : next.type === 'ferry' ? r.ferry.name : 'Arrival')]
    : [el('p', {}, 'Leave ' + r.from), el('p', { class: 'drive-big num' }, T(p.leaveAt)), el('p', {}, core.fmt.day(p.leaveAt))];
  const rows = list.filter((x) => !(moving && x === next) && !(moving && x.b < Date.now() && !trip?.practice)).map((x) => el('li', {}, icon({ charge: 'zap', ferry: 'ship', end: 'flag' }[x.type]), el('span', { class: 'grow' }, x.type === 'charge' ? x.stop.station.name : x.type === 'ferry' ? `Ferry queue, by ${T(r.ferry.queueBy)}` : r.to), el('span', { class: 'num' }, T(x.a))));
  const left = all.filter((x) => x.type === 'charge' && !list.includes(x) && (!moving || trip?.practice || +x.b > Date.now()));
  if (left.length) rows.push(el('li', {}, icon('zap'), el('span', { class: 'grow' }, `Charging, about ${left.length} ${left.length > 1 ? 'stops' : 'stop'}`), el('span', { class: 'num' }, core.fmt.mins(left.reduce((n, x) => n + x.stop.minutes, 0)))));
  return el('div', { class: 'drive-sign' }, el('div', { class: 'drive-lead' }, head), el('ul', {}, rows));
}
function timeline(m, list, next) {
  const { plan: p, from, on, trip } = m, r = route(), f = r.ferry;
  const out = [el('li', { class: 'drive-node' }, el('span', { class: 'drive-dot' }, icon(on ? 'locate-fixed' : 'car', 18)), el('div', { class: 'drive-body' },
    el('div', { class: 'drive-when num' }, T(p.leaveAt)), el('h3', {}, on ? trip.place : 'Leave ' + r.from), m.list.map((c) => socRow(c.id, c.soc))))];
  let prev = { km: from, t: +p.leaveAt };
  for (const x of list) {
    const mins = (x.a - prev.t) / MIN;
    if (mins >= 1) out.push(el('li', { class: 'drive-leg' }, `Drive ${core.fmt.mins(mins)}, ${Math.round(x.km - prev.km)} km`));
    out.push(x.type === 'charge' ? chargeNode(m, x, x === next) : x.type === 'ferry' ? el('li', { class: 'drive-node ferry' }, el('span', { class: 'drive-dot' }, icon('ship', 18)), el('div', { class: 'drive-body' },
      el('div', { class: 'drive-when num' }, `${T(x.a)} in the queue`), el('h3', {}, f.name),
      el('dl', { class: 'drive-ferry num' }, el('dt', {}, 'Queue closes'), el('dd', {}, T(f.queueBy)), el('dt', {}, 'Sails'), el('dd', {}, T(f.departs)), el('dt', {}, 'Lands'), el('dd', {}, T(f.arrives))),
      f.note && el('p', { class: 'small muted' }, f.note), p.atFerry && m.list.map((c) => p.atFerry[c.id] != null && socRow(c.id, p.atFerry[c.id])),
      navBtn(...port(), 'Navigate to the ferry', 'quiet wide')))
      : el('li', { class: 'drive-node' }, el('span', { class: 'drive-dot' }, icon('flag', 18)), el('div', { class: 'drive-body' }, el('div', { class: 'drive-when num' }, T(x.a)), el('h3', {}, r.to), m.list.map((c) => p.end?.[c.id] != null && socRow(c.id, p.end[c.id])), navBtn(...lastPoint(), 'Navigate', 'quiet wide'))));
    prev = { km: x.km, t: +x.b };
  }
  return el('ol', { class: 'drive-line' }, out);
}
function chargeNode(m, x, isNext) {
  const s = x.stop.station;
  return el('li', { class: 'drive-node charge' + (isNext ? ' next' : '') }, el('span', { class: 'drive-dot num' }, String(x.n)), el('div', { class: 'drive-body' },
    el('div', { class: 'drive-when num' }, `${T(x.a)} to ${T(x.b)}`, el('b', {}, core.fmt.mins(x.stop.minutes))),
    el('h3', {}, s.name), cleverMark(s), el('p', { class: 'small muted' }, facts(s)),
    Object.entries(x.stop.cars).map(([id, c]) => socRow(id, c.from, c.to)),
    el('p', { class: 'small' }, priceText(s), s.detourMin ? `. ${s.detourMin} min off the road` : ''),
    s.use && el('p', { class: 'small muted' }, s.use),
    m.plan.warnings.filter((w) => w.includes(s.name)).map((w) => el('p', { class: 'small drive-note' }, w)),
    el('div', { class: 'drive-acts' }, navBtn(s.lat, s.lng), el('button', { class: 'btn drive-block', onclick: () => blockSheet(s) }, icon('ban'), "Can't charge here"))));
}
const both = (l) => [...new Set(l)].join(' and ');
function render(force) {
  if (!ui || !core.state) return;
  model = build();
  const m = model, p = m.plan, list = p.ok ? nodes(m) : [], now = Date.now();
  const live = m.travel && !m.trip?.practice;
  const next = p.ok ? list.find((x) => !live || x.type === 'end' || +x.b > now) : null;
  renderNotes(m);
  const sig = JSON.stringify([dir, choice(), preferClever(), m.list, m.blocked, m.trip, list.indexOf(next), live && now > p.leaveAt, live && next && now > next.a, live && m.on && now - m.trip.saved > 30 * MIN]);
  if (sig !== planSig || force) {
    planSig = sig;
    ui.way.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dir === dir)));
    ui.cars.replaceChildren(icon('car'), el('span', { class: 'grow' }, el('b', {}, choice() === 'both' ? 'Both cars' : carName(choice())), ' ', el('span', { class: 'muted num' }, `start at ${both(m.start.map((c) => c.soc + '%'))}, range ${both(m.start.map((c) => c.range))} km`)), icon('pencil', 18));
    const chosen = p.ok && m.on && list.slice(list.indexOf(next)).find((x) => x.type === 'charge' && x.stop.station.id === m.trip.via)?.stop.station;
    const acts = el('div', { class: 'drive-acts' }, el('button', { class: 'btn wide drive-need', onclick: chargeSheet }, icon('zap'), 'We need to charge'),
      chosen && [navBtn(chosen.lat, chosen.lng, 'Navigate', 'quiet'), el('button', { class: 'btn drive-block', onclick: () => blockSheet(chosen) }, icon('ban'), "Can't charge here")],
      m.trip && el('button', { class: 'btn quiet', onclick: () => { setTrip(null); render(); scrollTo(0, 0); core.toast('Back to the original plan'); } }, 'Original plan'));
    const state = m.on
      ? el('p', { class: 'small muted' }, m.trip.practice ? `Practice run from ${m.trip.place}. Today is not the driving day, so it uses planned times.` : `New plan from ${m.trip.place} at ${T(m.trip.at)}.` + (now - m.trip.saved > 30 * MIN ? ' That is a while ago, so update it.' : ''))
      : m.trip && el('p', { class: 'small muted' }, 'You changed the chargers in this plan.');
    if (p.ok) {
      const others = p.warnings.filter((w) => w !== tightText(p) && !p.stops.some((s) => w.includes(s.station.name)));
      ui.top.replaceChildren(...[sign(m, list, next), live && now > new Date(route().ferry.departs) ? null : ferryLine(p, m.from), state, acts, ...others.map((w) => warn(w))].filter(Boolean));
const was = ui.plan.querySelector('.drive-guide')?.open;
      ui.plan.replaceChildren(el('h2', {}, 'Charging'), el('p', {}, 'You choose where to charge on the way. Tap "We need to charge" and the app finds the best place from where you are.'),
        el('details', { class: 'drive-more drive-guide', open: !!was }, el('summary', {}, 'Rough guide with example stops'), el('p', { class: 'small muted' }, `${p.stops.length ? `${p.stops.length} charging ${p.stops.length > 1 ? 'stops' : 'stop'}, ${core.fmt.mins(p.chargeMin)} in all` : 'No charging needed'}. ${core.fmt.mins(p.driveMin)} of driving. This is only used to work out when to leave. All times and battery levels are estimates.`), timeline(m, list, next)), stationList());
    } else {
      ui.top.replaceChildren(...[warn(el('b', {}, 'No plan works right now. '), p.reason || 'No charger is close enough.'), state, acts].filter(Boolean));
      ui.plan.replaceChildren(el('h2', {}, 'Chargers ahead'), options(m, m.from, m.list, m.blocked, null), stationList());
    }
    drawStops();
  }
  weather(m);
}
/** Every charger we know along this route, in driving order. */
function stationList() {
  const r = route(), rep = reports();
  return el('details', { class: 'drive-more' }, el('summary', {}, `All ${r.stations.length} chargers on the route`), el('ul', { class: 'rows' }, [...r.stations].sort((a, b) => posKm(a) - posKm(b)).map((s) => el('li', {},
    el('div', { class: 'grow' }, el('b', {}, s.name), el('p', { class: 'small muted num' }, `${Math.round(s.km)} km from ${r.from} · ${facts(s)}`), cleverMark(s), rep[s.id]?.status === 'blocked' && el('p', { class: 'small drive-no' }, 'Reported blocked')),
    el('a', { class: 'icon-btn', href: nav(s.lat, s.lng), target: '_blank', rel: 'noopener', 'aria-label': `Navigate to ${s.name}` }, icon('navigation'))))));
}
function renderNotes(m) {
  const all = Object.values(reports()).filter((r) => r.status === 'blocked' && stationOf(r.station));
  const lost = mine().filter((r) => stationOf(r.station) && Date.now() - new Date(r.at) < 6 * HOUR);
  const sig = JSON.stringify([dir, all.map((r) => [r.station, r.person, core.fmt.ago(r.at)]), lost]);
  if (sig === noteSig) return;
  noteSig = sig;
  ui.notes.replaceChildren(...[
    lost.length && warn(el('p', {}, `The others have not been told about ${lost.map((r) => stationOf(r.station).name).join(', ')}.`), el('button', { class: 'btn quiet drive-gap', onclick: async (e) => { e.currentTarget.disabled = true; let ok = true; for (const r of lost) ok = (await send(r)) && ok; noteSig = ''; render(true); core.toast(ok ? 'Shared with everyone' : 'Still no connection', !ok); } }, 'Share now')),
    all.length && el('ul', { class: 'rows' }, all.map((r) => el('li', {}, icon('ban'), el('div', { class: 'grow' }, el('b', {}, stationOf(r.station).name), el('p', { class: 'small muted' }, `Reported blocked by ${r.unsent || r.person === core.state.me ? 'you' : r.person} ${core.fmt.ago(r.at)}. The plan avoids it.`)),
      el('button', { class: 'btn quiet', onclick: (e) => { e.currentTarget.disabled = true; works(r.station); } }, 'Works again')))),
  ].filter(Boolean));
  ui.notes.hidden = !all.length && !lost.length;
}

/* ---------- reports ---------- */
function keep(r) { core.local.set('drive.mine', [...mine().filter((x) => x.station !== r.station), r]); }
/** Saved on the phone first, so it counts without signal. Returns true once the others can see it. */
async function send(r) {
  try {
    await core.act('charge.report', { station: r.station, car: r.car, status: r.status, soc: r.soc });
    core.local.set('drive.mine', mine().filter((x) => !(x.station === r.station && x.at === r.at)));
    return true;
  } catch { return false; } finally { render(); }
}
async function works(id) {
  const t = getTrip();
  if (t?.skip?.includes(id)) {
    const skip = t.skip.filter((x) => x !== id);
    setTrip(t.km != null || t.via || skip.length ? { ...t, skip } : null);
  }
  const r = { station: id, car: choice(), status: 'ok', soc: null, at: new Date().toISOString(), unsent: true };
  keep(r); render();
  core.toast((await send(r)) ? 'Marked as working' : 'Marked on this phone only. No connection.');
}

/* ---------- alternatives ---------- */
function ahead(km, list, blocked) {
  const by = {};
  for (const c of list) for (const o of nextChargers(dir, { km, carId: c.id, range: c.range, soc: c.soc, blocked })) (by[o.station.id] ||= { station: o.station, distanceKm: o.distanceKm, cars: {}, safe: true, can: true }).cars[c.id] = o;
  return Object.values(by).map((o) => { const v = Object.values(o.cars); return { ...o, safe: v.length === list.length && v.every((c) => c.safe), can: v.length === list.length && v.every((c) => c.arriveSoc > 0) }; }).sort((a, b) => (preferClever() ? (b.safe && b.station.clever === true) - (a.safe && a.station.clever === true) : 0) || Math.abs(a.distanceKm) - Math.abs(b.distanceKm));
}
function options(m, km, list, blocked, choose) {
  const all = ahead(km, list, blocked);
  if (!all.length) return el('p', { class: 'empty' }, 'No other chargers ahead on this route.');
  const some = (part) => el('ul', { class: 'drive-opts' }, part.map((o) => el('li', { class: 'card' }, el('div', {}, el('h3', {}, o.station.name), cleverMark(o.station), el('p', { class: 'small muted' }, `${o.distanceKm < -1 ? `Turn back ${Math.round(-o.distanceKm)} km` : o.distanceKm <= 1 ? 'Right beside it' : `${Math.round(o.distanceKm)} km ahead`} · ${facts(o.station)}`)),
    list.map((c) => { const a = o.cars[c.id]?.arriveSoc; return a > 0 ? socRow(c.id, a) : el('p', { class: 'small drive-no' }, `Out of reach for the ${carName(c.id)}`); }),
    o.can && !o.safe && el('p', { class: 'small drive-no' }, 'Cutting it close. Drive slower to save battery.'),
    el('div', { class: 'drive-acts' }, navBtn(o.station.lat, o.station.lng, 'Navigate', 'quiet'), choose && o.can && el('button', { class: 'btn', onclick: () => choose(o) }, 'Go here')))));
  return el('div', { class: 'block' }, some(all.slice(0, 5)), all.length > 5 && el('details', { class: 'drive-more' }, el('summary', {}, `${all.length - 5} more chargers`), some(all.slice(5))));
}

/* ---------- "Can't charge here" ---------- */
function blockSheet(st) {
  const m = model, stop = m.plan.stops.find((s) => s.station.id === st.id), soc = {};
  let reason = null, result = null, at;
  m.list.forEach((c) => { soc[c.id] = Math.max(1, Math.round(stop?.cars[c.id]?.from ?? socAt(m.plan, c.id, st.km, c.soc, m.from))); });
  const arrived = m.travel ? null : stop?.arriveAt;
  const out = el('div', { class: 'block' });
  const list = () => m.list.map((c) => ({ ...c, soc: soc[c.id] }));
  const avoid = () => [...new Set([...m.blocked, ...blockedIds(), st.id])];
  const calc = () => {
    at = arrived || clock(m, posKm(st));
    result = solve({ cars: list(), blocked: avoid(), fromKm: posKm(st), at }, null, true);
    const p = result, first = p.ok && p.stops[0];
    out.replaceChildren(...[
      el('h2', {}, 'Best new plan'),
      p.ok ? el('div', { class: 'card block drive-new' }, first
        ? [el('h3', {}, first.station.name), cleverMark(first.station), el('p', { class: 'num' }, `${Math.max(0, Math.round(first.station.km - st.km))} km ahead. Arrive ${T(first.arriveAt)}, charge ${core.fmt.mins(first.minutes)}.`), Object.entries(first.cars).map(([id, c]) => socRow(id, c.from, c.to)), p.stops.length > 1 && el('p', { class: 'small muted' }, 'Then ' + p.stops.slice(1).map((s) => s.station.name).join(', ') + '.')]
        : el('h3', {}, 'Drive on. No more charging needed.'), ferryLine(p, posKm(st)), p.warnings.filter((w) => w !== tightText(p)).map((w) => el('p', { class: 'small' }, w)), el('button', { class: 'btn wide', onclick: () => use(null) }, 'Use this plan'))
        : warn(el('b', {}, 'No full plan works from here. '), p.reason || '', ' Pick a charger below.'),
      el('h2', {}, 'Or pick another charger'), options(m, posKm(st), list(), avoid(), use),
    ]);
  };
  const chips = REASONS.map(([k, t]) => el('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => { reason = reason === k ? null : k; chips.forEach((c, i) => c.setAttribute('aria-pressed', String(REASONS[i][0] === reason))); } }, t));
  const body = el('div', { class: 'block drive-sheet' }, el('p', { class: 'muted' }, st.name), el('h3', {}, "What's wrong?"), el('div', { class: 'chips' }, chips),
    el('h3', {}, 'Battery now'), m.list.map((c) => battery(c.id, soc[c.id], (v) => { soc[c.id] = v; calc(); })),
    el('p', { class: 'small muted' }, m.travel ? 'The new plan starts here, now.' : `You are not driving yet, so this starts at the planned arrival, ${T(arrived || clock(m, posKm(st)))}.`), out);
  calc();
  const close = core.sheet("Can't charge here", body);

  function use(o) {
    const to = o?.station || (result.ok && result.stops[0]?.station) || null;
    const report = { station: st.id, car: choice(), status: 'blocked', soc: Math.min(...Object.values(soc)), at: new Date().toISOString(), unsent: true };
    keep(report);
    const skip = [...new Set([...(m.trip?.skip || []), st.id])], via = o ? o.station.id : null;
    // Before leaving, plan again from the start so the leaving time stays right.
    const start = m.travel ? clock(m, posKm(st)) : at;
    if ((m.travel || m.on) && o && o.distanceKm < -1) { // turning back: plan from that charger
      const there = Object.fromEntries(Object.entries(o.cars).map(([id, c]) => [id, c.arriveSoc]));
      setTrip({ km: posKm(o.station), at: new Date(+start + (-o.distanceKm / 75) * HOUR).toISOString(), soc: there, place: o.station.name, skip, via, practice: !m.travel });
    } else if (m.travel || m.on) setTrip({ km: posKm(st), at: start.toISOString(), soc, place: st.name, skip, via, practice: !m.travel });
    else setTrip({ skip, via });
    render();
    const p = model.plan, first = p.ok && p.stops.find((s) => s.station.id === to?.id);
    const status = el('p', { class: 'small', role: 'status' }, 'Telling the app this charger is blocked…');
    const told = el('p', { class: 'small', role: 'status' });
    const why = reason ? REASONS.find((r) => r[0] === reason)[1] : 'Blocked';
    const tell = el('button', { class: 'btn quiet wide', onclick: async () => {
      tell.disabled = true; told.textContent = 'Sending…';
      const note = `${why}.` + (to ? ` We go to ${to.name} instead.` : ' We drive on.');
      try {
        const r = await core.push('ping', { ping: { kind: 'charger', place: st.name.slice(0, 80), note: note.slice(0, 200), lat: st.lat, lng: st.lng } });
        const n = r?.reached?.length || 0;
        told.textContent = n ? `Sent as a notification to ${r.reached.join(', ')}.` : 'Saved in the app, but nobody has notifications on. Call them.'; tell.hidden = true;
      } catch (e) { tell.disabled = false; told.textContent = e?.message === 'slow_down' ? 'Not sent. Wait a minute and try again.' : 'Not sent. The others have not been told. Call them, or try again with signal.'; }
    } }, icon('bell-ring'), 'Tell the other car');
    body.replaceChildren(...[
      to ? el('div', { class: 'block' }, el('p', { class: 'muted' }, m.travel ? 'Go to' : 'New stop'), el('h2', {}, to.name), first && el('p', { class: 'num' }, `Arrive about ${T(first.arriveAt)}`), navBtn(to.lat, to.lng, 'Navigate', 'wide')) : el('h2', {}, 'Drive on. No more charging needed.'),
      o && p.viaFailed && warn('The full plan could not be built around this stop. Update where you are once you have charged there.'),
      !p.ok ? warn(p.reason || 'No full plan works from here.') : m.travel || m.on ? ferryLine(p, posKm(st)) : el('p', {}, `Your full plan is updated. Leave at ${T(p.leaveAt)}.`),
      tell, el('p', { class: 'small muted' }, 'Goes to everyone on the trip.'), told, status, el('button', { class: 'btn quiet wide', onclick: () => { close(); scrollTo(0, 0); } }, 'Show the new plan'),
    ].filter(Boolean));
    body.closest('dialog').scrollTo(0, 0);
    send(report).then((ok) => { status.textContent = ok ? 'The charger is marked as blocked for everyone.' : 'No connection. Your plan is updated on this phone, but the others have not been told.'; });
  }
}

/* ---------- "We need to charge" ---------- */
function chargeSheet() {
  const m = model, r = route(), f = r.ferry, soc = {}, touched = {};
  const ref = m.plan.ok ? m.plan : m.base.ok ? m.base : null, from = m.plan.ok ? m.from : 0;
  const spots = [{ km: 0, name: r.from }, ...r.stations.map((s) => ({ km: posKm(s), name: s.name })), { km: f.km, name: 'Ferry port, before sailing' }, { km: f.km + 0.1, name: 'On or off the ferry', as: 'the ferry' }].sort((a, b) => a.km - b.km);
  const guess = m.travel && ref ? kmAt(ref, Date.now(), from) : m.from;
  const sailed = m.travel && Date.now() >= new Date(f.departs) && Math.abs(guess - f.km) < 0.05;
  let spot = spots.filter((s) => s.km <= guess + (sailed ? 0.15 : 0.05)).pop() || spots[0], gps = null, timer, avoid = [...m.blocked];
  const place = () => gps || spot;
  const kmNow = () => (m.travel && Date.now() >= new Date(f.departs) && Math.abs(place().km - f.km) < 0.05 ? f.km + 0.1 : place().km);
  const batt = el('div', { class: 'block' }), out = el('div', { class: 'block', 'aria-live': 'polite' }), msg = el('p', { class: 'small', role: 'status' });
  const level = () => {
    m.list.forEach((c) => { if (!touched[c.id]) soc[c.id] = ref ? Math.max(1, Math.min(100, socAt(ref, c.id, Math.max(from, kmNow()), c.soc, from))) : c.soc; });
    batt.replaceChildren(...m.list.map((c) => battery(c.id, soc[c.id], (v) => { soc[c.id] = v; touched[c.id] = true; calc(); })));
  };
  const when = () => clock(m, kmNow());
  const list = () => m.list.map((c) => ({ ...c, soc: soc[c.id] }));
  const save = (o) => { setTrip({ km: kmNow(), at: when().toISOString(), soc: { ...soc }, place: place().as || place().name, skip: [...new Set([...(m.trip?.skip || []), ...avoid.filter((x) => !blockedIds().includes(x))])], via: o.station.id, practice: !m.travel }); render(); };

  function calc() { clearTimeout(timer); out.setAttribute('aria-busy', 'true'); timer = setTimeout(show, 200); }
  function show() {
    out.removeAttribute('aria-busy');
    const found = bestChargers(dir, { cars: list(), km: kmNow(), at: when(), blocked: avoid, preferClever: preferClever() });
    if (!found.length) {
      const full = Math.min(...Object.values(soc)) >= 80;
      return out.replaceChildren(...(full ? [el('h2', {}, 'No need to charge yet'), el('p', {}, 'Both batteries are nearly full. Drive on.')]
        : [warn(el('b', {}, 'No charger is safely within reach. '), 'Slow down to 80 km/h and turn the heating down. These are the nearest ones:'), options(m, kmNow(), list(), avoid, null)]));
    }
    const [best, ...rest] = found;
    out.replaceChildren(el('h2', {}, best.afterFerry ? 'Wait until after the ferry' : 'Go here'), card(best, true), ...(rest.length ? [el('h2', {}, 'Or one of these'), el('ul', { class: 'drive-opts' }, rest.slice(0, 2).map((o) => el('li', { class: 'card' }, card(o, false))))] : []));
  }
  const away = (o) => (o.afterFerry ? `${Math.max(1, Math.round(o.station.km - f.km))} km after the ferry` : o.distanceKm < -1 ? `Turn back ${Math.round(-o.distanceKm)} km` : o.distanceKm <= 1 ? 'Right here' : `${Math.round(o.distanceKm)} km ahead`);
  function card(o, top) {
    const s = o.station, late = o.spareMin != null && o.spareMin < 0;
    const told = el('p', { class: 'small', role: 'status' });
    const tell = top && el('button', { class: 'btn quiet', onclick: async () => {
      tell.disabled = true; told.textContent = 'Sending…';
      try {
        const x = await core.push('ping', { ping: { kind: 'custom', place: s.name.slice(0, 80), note: 'We charge here.', lat: s.lat, lng: s.lng } });
        const n = x?.reached || []; told.textContent = n.length ? `Sent to ${n.join(', ')}.` : 'Saved in the app, but nobody has notifications on. Call them.';
      } catch { tell.disabled = false; told.textContent = 'Not sent. Call them, or try again with signal.'; }
    } }, icon('bell-ring'), 'Tell the others');
    const start = o.afterFerry
      ? el('button', { class: 'btn' + (top ? ' wide' : ' quiet'), onclick: () => { save(o); close(); scrollTo(0, 0); } }, 'Charge there')
      : el('a', { class: 'btn' + (top ? ' wide' : ' quiet'), href: nav(s.lat, s.lng), target: '_blank', rel: 'noopener', onclick: () => { save(o); close(); scrollTo(0, 0); } }, icon('navigation'), 'Navigate');
    return el('div', { class: 'block drive-pick' + (top ? ' top' : '') }, el('div', {}, el('h3', {}, s.name), cleverMark(s), el('p', { class: 'small muted' }, `${away(o)} · ${facts(s)}`)),
      el('p', { class: 'num' }, `There about ${T(o.at)}. Charge about ${core.fmt.mins(o.minutes)}.`),
      Object.entries(o.cars).map(([id, c]) => socRow(id, c.from, c.to)),
      !o.safe && el('p', { class: 'small drive-no' }, 'Cutting it close. Drive slower to save battery.'),
      late && el('p', { class: 'small drive-no' }, `You would miss the ferry queue by ${core.fmt.mins(-o.spareMin)}.`),
      top && el('p', { class: 'small' }, priceText(s), s.detourMin ? `. ${s.detourMin} min off the road.` : '.'),
      start,
      top && el('div', { class: 'drive-acts' }, el('button', { class: 'btn drive-block', onclick: () => {
        avoid = [...new Set([...avoid, s.id])];
        if (!m.travel) { show(); core.toast('Practice run: skipped here, not reported to the others.'); return; }
        const report = { station: s.id, car: choice(), status: 'blocked', soc: null, at: new Date().toISOString(), unsent: true };
        keep(report); show(); render();
        send(report).then((ok) => core.toast(ok ? `${s.name} is marked as blocked for everyone` : 'Marked on this phone only. No connection.', !ok));
      } }, icon('ban'), 'Full or broken'), tell), top && told);
  }

  const select = el('select', { class: 'input', 'aria-label': 'Last place you passed', onchange: () => { gps = null; msg.textContent = ''; spot = spots[select.value]; level(); calc(); } }, spots.map((s, i) => el('option', { value: String(i) }, `${s.name} (${Math.round(s.km)} km)`)));
  select.value = String(spots.indexOf(spot));
  const find = el('button', { class: 'btn quiet wide', onclick: () => {
    if (!navigator.geolocation) { msg.textContent = 'This phone does not share its position. Choose a place instead.'; return; }
    find.disabled = true; msg.textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition((g) => {
      find.disabled = false;
      const s = snap(g.coords.latitude, g.coords.longitude);
      if (s.off > 40) { msg.textContent = `You are about ${Math.round(s.off)} km from this route. Choose a place instead.`; return; }
      const near = spots.filter((x) => x.km <= s.km + 0.05).pop();
      gps = { km: s.km, name: near && s.km - near.km > 1 ? `${Math.round(s.km - near.km)} km past ${near.name}` : near?.name || r.from };
      if (near) { spot = near; select.value = String(spots.indexOf(near)); }
      msg.textContent = `Found you: ${gps.name}.` + (s.off > 3 ? ` You are ${Math.round(s.off)} km off the route, so the distance is rough.` : '');
      level(); calc();
    }, (e) => { find.disabled = false; msg.textContent = e.code === 1 ? 'Location is turned off for this page. Choose a place instead.' : 'Could not find you. Choose a place instead.'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  } }, icon('locate-fixed'), 'Use my position');
  level(); show();
  const close = core.sheet('We need to charge', el('div', { class: 'block drive-sheet' },
    el('h3', {}, 'Battery now'), batt, el('h3', {}, 'Where are you?'), find, msg, el('label', { class: 'field' }, 'Or the last place you passed', select),
    !m.travel && el('p', { class: 'small muted' }, 'Today is not the driving day, so this is a practice run with the planned times.'), out,
    el('p', { class: 'small muted' }, "The app can't see if a plug is free right now. Check the charging app before you turn off the road.")));
  if (m.travel) find.click();
}

/* ---------- cars and range ---------- */
function carSheet() {
  const box = el('div', { class: 'block drive-sheet' });
  const seg = [['both', 'Both'], ...IDS.map((id) => [id, carName(id)])].map(([k, t]) => el('button', { 'aria-pressed': String(choice() === k), onclick: () => { core.local.set('drive.cars', k); draw(); render(); } }, t));
  const draw = () => {
    seg.forEach((b, i) => b.setAttribute('aria-pressed', String(['both', ...IDS][i] === choice())));
    box.replaceChildren(el('div', { class: 'seg', role: 'group', 'aria-label': 'Which car' }, seg), ...cars().map((c) => el('div', { class: 'card block' }, el('h3', {}, CARS[c.id].name),
      battery(c.id, c.soc, (v) => { saveCar(c.id, dir, v); render(); }, 100, '%', 5, 'At start'), battery(c.id, c.range, (v) => { saveCar(c.id, 'range', v); render(); }, 600, 'km', 10, 'Range'))),
    el('label', { class: 'card drive-switch' }, el('span', { class: 'grow' }, el('b', {}, 'Prefer Clever'), el('p', { class: 'small muted' }, 'Choose chargers that work with Clever when the plan allows it.')), el('input', { type: 'checkbox', role: 'switch', class: 'check', checked: preferClever(), onchange: (e) => { core.local.set('drive.clever', e.currentTarget.checked); render(); } })),
    el('p', { class: 'small muted' }, 'Range means winter motorway driving on a full battery, with skis and luggage. Lower it if the car uses more than planned.'),
    el('button', { class: 'btn quiet wide', onclick: () => { core.local.del('drive.set'); core.local.del('drive.clever'); draw(); render(); } }, 'Reset to normal'));
  };
  draw(); core.sheet('Cars and range', box);
}

/* ---------- map ---------- */
let map, base, dots, mapDir, unlocked = false;
function lock(on) {
  unlocked = !on;
  const fine = matchMedia('(pointer: fine)').matches;
  for (const h of ['touchZoom', 'scrollWheelZoom', 'doubleClickZoom']) map[h]?.[on ? 'disable' : 'enable']();
  map.dragging[on && !fine ? 'disable' : 'enable']();
  ui.mapBtn.replaceChildren(icon(on ? 'maximize-2' : 'check', 18), on ? 'Move the map' : 'Done moving');
}
function openMap() {
  if (map || !ui) return;
  if (!window.L) { ui.map.replaceChildren(el('p', { class: 'empty' }, 'The map needs a connection. The chargers are listed above.')); return; }
  const box = el('div', { class: 'drive-map', role: 'region', 'aria-label': 'Route map' });
  ui.map.replaceChildren(box, ui.mapBtn, el('p', { class: 'small muted drive-key' }, el('span', {}, el('i', { class: 'clever' }), 'Works with Clever'), el('span', {}, el('i'), 'Other charger'), el('span', {}, el('i', { class: 'bad' }), 'Reported blocked')));
  map = window.L.map(box, { scrollWheelZoom: false, dragging: false, touchZoom: false, doubleClickZoom: false, zoomSnap: 0.5 });
  window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  map.attributionControl.setPrefix(false);
  base = window.L.layerGroup().addTo(map); dots = window.L.layerGroup().addTo(map);
  map.setView([59, 10.5], 6);
  map.on('click', () => { if (!unlocked) lock(false); });
  lock(true);
}
function fit() { map.invalidateSize(); map.fitBounds(window.L.latLngBounds(route().segments.flatMap((s) => s.line)), { padding: [18, 18], animate: false }); }
function drawStops() {
  if (!map || !ui) return;
  const L = window.L, r = route(), rep = reports(), p = model.plan;
  if (mapDir !== dir) {
    mapDir = dir; base.clearLayers();
    L.polyline([port(), landing()], { className: 'drive-sea', weight: 3, dashArray: '4 8', interactive: false }).addTo(base);
    for (const g of r.segments) { L.polyline(g.line, { className: 'drive-edge', weight: 8, interactive: false }).addTo(base); L.polyline(g.line, { className: 'drive-road', weight: 4.5, interactive: false }).addTo(base); }
    if (ui.map.offsetWidth) fit(); else mapDir = null;
  }
  dots.clearLayers();
  const popup = (s) => () => {
    const b = rep[s.id]?.status === 'blocked' ? rep[s.id] : null;
    return el('div', { class: 'drive-pop' }, el('h3', {}, s.name), cleverMark(s), el('p', {}, facts(s)), el('p', {}, priceText(s)), b && el('p', { class: 'drive-no' }, `Reported blocked ${core.fmt.ago(b.at)}`), navBtn(s.lat, s.lng));
  };
  const planned = p.ok ? p.stops.map((s) => s.station.id) : [];
  for (const s of r.stations) if (!planned.includes(s.id)) {
    const bad = rep[s.id]?.status === 'blocked';
    L.circleMarker([s.lat, s.lng], { radius: 6, weight: 2.5, fillOpacity: 1, className: 'drive-spot' + (bad ? ' bad' : s.clever === true ? ' clever' : ''), bubblingMouseEvents: false }).bindPopup(popup(s)).addTo(dots);
  }
  if (p.ok) p.stops.forEach((s, i) => L.marker([s.station.lat, s.station.lng], { title: `${i + 1}. ${s.station.name}`, zIndexOffset: 500, icon: L.divIcon({ className: 'drive-pin', html: String(i + 1), iconSize: [32, 32] }) }).bindPopup(popup(s.station)).addTo(dots));
}

/* ---------- weather ---------- */
async function weather(m) {
  if (!m.plan.ok) { ui.wx.hidden = true; ui.wxTop.replaceChildren(); return; }
  ui.wx.hidden = false;
  const p = m.plan, f = route().ferry, first = route().segments[0].line[0], pts = [];
  if (!m.on) pts.push({ name: route().from, lat: first[0], lng: first[1], at: p.leaveAt });
  for (const x of nodes(m)) {
    if (x.type === 'charge') pts.push({ name: x.stop.station.name, lat: x.stop.station.lat, lng: x.stop.station.lng, at: x.a });
    if (x.type === 'ferry') { const a = port(), b = landing(); pts.push({ name: 'Ferry port', lat: a[0], lng: a[1], at: x.a }, { name: 'Off the ferry', lat: b[0], lng: b[1], at: new Date(f.arrives) }); }
    if (x.type === 'end') { const e = lastPoint(); pts.push({ name: route().to, lat: e[0], lng: e[1], at: x.a }); }
  }
  const key = JSON.stringify(pts.map((x) => [x.name, Math.round(x.at / HOUR)]));
  if (key === wxKey && Date.now() - wxAt < 20 * MIN) return;
  if (key !== wxKey) { ui.wxTop.replaceChildren(); ui.wxList.replaceChildren(el('p', { class: 'muted' }, 'Getting the forecast…')); }
  wxKey = key; wxAt = Date.now();
  let got = null;
  try { wx ||= await import('../weather.js'); got = await wx.along(pts); } catch (e) { console.warn('Weather could not load', e); }
  if (key !== wxKey) return;
  const known = got?.filter((x) => x.temp != null) || [];
  if (!known.length) {
    wxAt = Date.now() - 18 * MIN; // try again in two minutes
    const far = Math.min(...pts.map((x) => +x.at)) - Date.now() > 14 * 24 * HOUR;
    ui.wxList.replaceChildren(el('p', { class: 'empty' }, far ? 'Too early for a forecast. It comes about two weeks before the drive.' : 'Could not get the forecast. Check the weather before you leave.')); ui.wxTop.replaceChildren(); return;
  }
  const snowy = (x) => x.snowfall > 0 || SNOW.includes(x.code), cold = known.filter((x) => x.temp < -10), snow = known.filter(snowy);
  ui.wxList.replaceChildren(el('ul', { class: 'rows' }, got.map((x) => {
    const d = x.temp == null ? { text: 'No forecast', icon: 'info' } : wx.describe(x.code);
    return el('li', {}, icon(d.icon, 24), el('div', { class: 'grow' }, el('b', {}, x.name), el('p', { class: 'small muted num' }, `${T(x.at)} · ${d.text}` + (x.wind >= 10 ? ` · ${Math.round(x.wind)} m/s wind` : ''))), x.temp != null && el('b', { class: 'drive-temp num' + (x.temp < -10 ? ' drive-no' : '') }, `${Math.round(x.temp)}°`.replace('-', '−')));
  })), ...(known.some((x) => x.stale) ? [el('p', { class: 'small muted' }, 'This is an older forecast. A new one could not be fetched.')] : []));
  const where = (l) => { const n = [...new Set(l.map((x) => x.name))]; return n.length > 3 ? `${n.length} places, from ${n[0]} on` : n.join(', '); };
  ui.wxTop.replaceChildren(...(cold.length || snow.length ? [warn(el('p', {}, [cold.length && `Colder than −10° at ${where(cold)}.`, snow.length && `Snow at ${where(snow)}.`].filter(Boolean).join(' ') + ' Range drops, so the cars may need more charging than planned.'), el('button', { class: 'btn quiet drive-gap', onclick: carSheet }, 'Lower the range'))] : []));
}

/* ---------- section ---------- */
const autoDir = () => (Date.now() >= HOME_FROM ? 'home' : 'out');
export default {
  mount(root, c) {
    core = c; ({ el, icon } = c); dir = autoDir();
    ui = { cars: el('button', { class: 'drive-cars', onclick: carSheet }), top: el('div', { class: 'block' }), wxTop: el('div'), notes: el('div', { class: 'block', hidden: true }), plan: el('section', { class: 'block' }), map: el('div', { class: 'drive-mapbox' }), wxList: el('div', { class: 'block' }) };
    ui.mapBtn = el('button', { class: 'btn quiet drive-mapbtn', onclick: () => lock(unlocked) });
    ui.way = [['out', 'Way there'], ['home', 'Way home']].map(([d, t]) => el('button', { 'data-dir': d, onclick: () => { picked = true; if (dir !== d) { dir = d; noteSig = ''; render(); } } }, t));
    ui.wx = el('section', { class: 'block' }, el('h2', {}, 'Weather on the way'), ui.wxList);
    root.append(el('div', { class: 'block' }, el('h1', { class: 'drive-title' }, 'Drive'), el('div', { class: 'seg', role: 'group', 'aria-label': 'Direction' }, ui.way), ui.top, ui.cars, ui.wxTop, ui.notes),
      el('div', { class: 'drive-cols' }, ui.plan, el('div', { class: 'drive-side' }, el('section', { class: 'block' }, el('h2', {}, 'Map'), ui.map), ui.wx,
        el('div', { class: 'notice' }, icon('info'), el('p', {}, "This app can't see if a charger is free right now. Check the operator's own app before you turn off the road.")))));
  },
  update() {
    if (!picked && dir !== autoDir()) { dir = autoDir(); noteSig = ''; }
    render();
  },
  show() {
    openMap();
    if (map) { map.invalidateSize(); drawStops(); }
  },
  hide() { if (map && unlocked) lock(true); },
};
