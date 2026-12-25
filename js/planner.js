// Charging planner for the cars. Pure functions, no page access. Contract: docs/BUILD.md
//
// How it works: walk the route from start to end and keep, at every charger, only the
// options that are not beaten on number of stops, time and every car's battery at once.
// At a stop all cars charge for the same time, because they drive together and the car
// that needs less may as well use the wait.

import out from './data/out.js';
import home from './data/home.js';

// curve: [battery %, kW from that level until the next]
export const CARS = {
  xc40: { name: 'Volvo XC40', kwh: 73, range: 230, curve: [[10, 125], [50, 100], [70, 60], [80, 38], [90, 22], [100, 12]] },
  id4: { name: 'VW ID.4', kwh: 77, range: 260, curve: [[10, 120], [50, 90], [70, 62], [80, 40], [90, 22], [100, 11]] },
};

export const ROUTES = { out, home };

const STOP_OVERHEAD = 5;      // minutes to park, plug in and pay
const FIRST_KM = 15;          // chargers this close after the ferry count as the first stop ashore
const COLD_KM = 40;           // battery still cold this far after a long rest
const COLD_SPEED = 0.55;
const FERRY_MARGIN = 15;      // minutes in hand at the ferry queue
const OFF_FERRY = 20;         // minutes to drive off the boat
const FEWER_STOPS_WORTH = 5;  // accept this many extra minutes for one stop less
const CLEVER_WORTH = 12;       // accept this many extra minutes to charge with Clever
const UNKNOWN_KW = 50;        // careful guess when the charger's power is not known
const UNKNOWN_DETOUR = 5;
const AT_CHARGER_KM = 1;      // a charger this close behind counts as "we are parked at it"
const BEHIND_KM = 25;
const SAFE_SOC = 10;
const BACKUP_SOC = 5;
const MIN = 60000;
const EPS = 1e-6;

const r1 = (n) => Math.round(n * 10) / 10;
const down1 = (n) => Math.floor(n * 10 + EPS) / 10;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// ---------- route ----------

const cache = new WeakMap();

function prepare(route) {
  const hit = cache.get(route);
  if (hit) return hit;
  const segs = [...route.segments].sort((a, b) => a.kmStart - b.kmStart);
  const pts = [{ km: segs[0].kmStart, min: 0, energy: 0 }];
  for (const s of segs) {
    const p = pts[pts.length - 1];
    const len = s.kmEnd - s.kmStart;
    pts.push({ km: s.kmEnd, min: p.min + s.hours * 60, energy: p.energy + len * (s.climb ?? 1) });
  }
  const at = (field) => (km) => {
    if (km <= pts[0].km) return 0;
    for (let i = 1; i < pts.length; i++) {
      if (km <= pts[i].km) {
        const a = pts[i - 1], b = pts[i];
        return b.km === a.km ? b[field] : a[field] + (b[field] - a[field]) * (km - a.km) / (b.km - a.km);
      }
    }
    return pts[pts.length - 1][field];
  };
  const p = { minAt: at('min'), energyAt: at('energy'), segs };
  cache.set(route, p);
  return p;
}

const near = (st, pt) => (pt ? (st.lat - pt[0]) ** 2 + ((st.lng - pt[1]) * 0.55) ** 2 : Infinity);

// Which side of the ferry is a charger on? Right at the harbour the km is the same on
// both sides, so use the map position.
function afterFerry(route, st) {
  if (!route.ferry) return false;
  const f = route.ferry.km;
  if (st.km !== f) return st.km > f;
  const { segs } = prepare(route);
  const before = segs.filter((s) => s.kmEnd <= f + EPS).at(-1);
  const after = segs.find((s) => s.kmStart >= f - EPS);
  return near(st, after?.line?.[0]) < near(st, before?.line?.at(-1));
}

function isCold(route, st) {
  if (afterFerry(route, st)) return st.km - route.ferry.km < COLD_KM;
  return route.id !== 'out' && st.km < COLD_KM; // only the drive out starts at the home chargers
}

// ---------- charging ----------

// Minutes to charge from 0 to each step of the curve, and back again.
function charger(car, kw, speed) {
  const steps = [[0, 0]];
  let t = 0, from = 0;
  const c = car.curve;
  for (let i = 0; i < c.length; i++) {
    const to = i + 1 < c.length ? c[i + 1][0] : 100;
    if (to <= from) continue;
    t += (to - from) / 100 * car.kwh / (Math.min(c[i][1], kw) * speed) * 60;
    steps.push([to, t]);
    from = to;
  }
  const walk = (x, a, b) => {
    for (let i = 1; i < steps.length; i++) {
      if (x <= steps[i][a]) {
        const p = steps[i - 1], q = steps[i];
        return p[b] + (q[b] - p[b]) * (x - p[a]) / (q[a] - p[a]);
      }
    }
    return steps.at(-1)[b];
  };
  return { steps, full: t, time: (soc) => walk(soc, 0, 1), soc: (min) => walk(min, 1, 0) };
}

// ---------- search ----------

// score is time plus preferences, stop is pure time. With a ferry to catch both count.
const beats = (a, b, hurry) => {
  if (a.n > b.n || a.score > b.score + EPS || (hurry && a.stop > b.stop + EPS)) return false;
  for (let c = 0; c < a.soc.length; c++) if (a.soc[c] < b.soc[c] - EPS) return false;
  return true;
};

function add(list, x, hurry) {
  for (const y of list) if (beats(y, x, hurry)) return;
  let k = 0;
  for (const y of list) if (!beats(x, y, hurry)) list[k++] = y;
  list.length = k;
  list.push(x);
}

// Everything the search needs: the points in driving order, and what each car uses between them.
function setup(route, cars, blocked, fromKm, startAfterFerry, minArrive, minEnd, preferClever, minFirst = minArrive) {
  const p = prepare(route);
  const ferryAhead = !!route.ferry && !startAfterFerry;
  // A lower limit may apply up to the first charger after the boat only; later stops keep the full reserve.
  const floor = (km) => (ferryAhead && km <= route.ferry.km + FIRST_KM ? minFirst : minArrive);
  const nodes = [{ type: 'start', km: fromKm }];
  const stations = route.stations
    .filter((s) => !blocked.has(s.id) && s.km >= fromKm - AT_CHARGER_KM && s.km <= route.km)
    .map((s) => ({ type: 'station', km: s.km, st: s, after: afterFerry(route, s), min: floor(s.km) }))
    .filter((s) => ferryAhead || !route.ferry || s.after)
    .sort((a, b) => a.km - b.km);
  nodes.push(...stations.filter((s) => !s.after));
  if (ferryAhead) nodes.push({ type: 'ferry', km: route.ferry.km, min: floor(route.ferry.km) });
  nodes.push(...stations.filter((s) => s.after));
  nodes.push({ type: 'end', km: route.km, min: minEnd });
  for (const n of nodes) {
    n.energy = p.energyAt(n.km);
    n.minutes = p.minAt(n.km);
    if (n.type === 'station') {
      const kw = n.st.kw > 0 ? n.st.kw : UNKNOWN_KW;
      n.cold = isCold(route, n.st);
      n.charge = cars.map((c) => charger(CARS[c.id], kw, n.cold ? COLD_SPEED : 1));
      n.fixed = STOP_OVERHEAD + (n.st.detourMin ?? UNKNOWN_DETOUR);
      // Under half a minute, so it only decides between otherwise equal sites.
      n.extra = 0.4 * (1 - Math.min(n.st.plugs ?? 1, 20) / 20);
      if (preferClever && n.st.clever !== true) n.extra += CLEVER_WORTH;
    }
  }
  const barrier = nodes.findIndex((n) => n.type === 'ferry');
  return { nodes, barrier, per: cars.map((c) => 100 / c.range) };
}

const legEnergy = (a, b) => Math.abs(b.energy - a.energy);
const legMinutes = (a, b) => Math.abs(b.minutes - a.minutes);

// Can it be done at all, from this point on, charging fully everywhere?
function feasible({ nodes, per }, from, soc) {
  let at = nodes[from], s = soc;
  for (let j = from + 1; j < nodes.length; j++) {
    const n = nodes[j];
    const arrive = s.map((v, c) => v - legEnergy(at, n) * per[c]);
    if (arrive.some((v) => v < n.min - EPS)) {
      if (n.type === 'station') continue;
      return false;
    }
    if (n.type === 'station') { at = n; s = s.map(() => 100); }
  }
  return true;
}

// Least stop time still needed from each point, worked out per car as if it drove alone.
// Rounded in the hopeful direction, so it can safely rule out options that cannot win.
const STEP = 2.5;
const LEVELS = 100 / STEP;
const level = (soc) => Math.min(LEVELS, Math.ceil(soc / STEP - EPS));

function lowerBounds({ nodes, barrier, per }, last, liking = true) {
  const arrive = nodes.map(() => per.map(() => new Float64Array(LEVELS + 1).fill(Infinity)));
  const leave = nodes.map(() => per.map(() => new Float64Array(LEVELS + 1).fill(Infinity)));
  per.forEach((perKm, c) => {
    for (let x = 0; x <= LEVELS; x++) if (x * STEP >= nodes[last].min - EPS) arrive[last][c][x] = 0;
    for (let i = last - 1; i >= 0; i--) {
      const n = nodes[i], go = leave[i][c], come = arrive[i][c];
      for (let j = i + 1; j <= last; j++) {
        const e = legEnergy(n, nodes[j]) * perKm;
        for (let x = 0; x <= LEVELS; x++) {
          const left = x * STEP - e;
          if (left >= nodes[j].min - EPS) go[x] = Math.min(go[x], arrive[j][c][level(left)]);
        }
        if (j === barrier) break;
      }
      if (n.type !== 'station') { come.set(go); continue; }
      const time = Array.from({ length: LEVELS + 1 }, (_, x) => n.charge[c].time(x * STEP));
      for (let s = 0; s <= LEVELS; s++) {
        let best = Infinity;
        for (let x = s; x <= LEVELS; x++) best = Math.min(best, go[x] + (x > s ? time[x - 1] - time[s] : 0));
        come[s] = n.fixed + (liking ? n.extra : 0) + best;
      }
    }
  });
  const worst = (table) => (i, soc) => {
    let m = 0;
    for (let c = 0; c < soc.length; c++) m = Math.max(m, table[i][c][level(soc[c])]);
    return m;
  };
  return { arrive: worst(arrive), leave: worst(leave) };
}

// One pass over the route. Returns the options left at node `last`.
//   ceiling: skip options that cannot finish within this many minutes of stops
//   ferryLimit: most stop minutes allowed before the ferry
//   liking: count preferences (Clever, bigger sites) as well as time
//   width: keep only this many of the best options per charger (a quick first try)
function sweep(problem, soc, last, bounds, { ceiling = 1e6, ferryLimit = 1e6, toFerry = null, width = Infinity, liking = true }) {
  const { nodes, barrier, per } = problem;
  const lists = nodes.map(() => []);
  lists[0].push({ i: 0, n: 0, score: 0, stop: 0, soc, prev: null, charge: 0 });

  for (let i = 0; i < last; i++) {
    const node = nodes[i];
    let ready = lists[i];
    if (!ready.length) continue;
    const early = i < barrier && !!toFerry;
    const hopeless = (l, side) => l.score + bounds[side](i, l.soc) > ceiling + EPS
      || (early && l.stop + toFerry[side](i, l.soc) > ferryLimit + EPS);

    if (node.type === 'station') {
      const leaving = [];
      for (const l of ready) {
        if (hopeless(l, 'arrive')) continue;
        const t0 = node.charge.map((ch, c) => ch.time(l.soc[c]));
        const longest = Math.ceil(Math.max(...node.charge.map((ch, c) => ch.full - t0[c])) - EPS);
        // Worth trying: just enough for each point ahead, where charging slows down, and every 5 minutes.
        const times = new Set([longest]);
        for (let t = 5; t < longest; t += 5) times.add(t);
        node.charge.forEach((ch, c) => {
          for (const [, t] of ch.steps) if (t > t0[c]) times.add(Math.ceil(t - t0[c] - EPS));
        });
        for (let j = i + 1; j <= last; j++) {
          let t = 0;
          for (let c = 0; c < per.length; c++) {
            const need = nodes[j].min + legEnergy(node, nodes[j]) * per[c];
            t = need > 100 + EPS ? Infinity : Math.max(t, node.charge[c].time(Math.min(100, need)) - t0[c]);
          }
          if (t < Infinity) times.add(Math.ceil(t - EPS));
          if (j === barrier) break; // nobody drives past the ferry
        }
        for (const t of times) {
          if (t <= 0) continue;
          const spent = node.fixed + t;
          const x = {
            i, n: l.n + 1, score: l.score + spent + (liking ? node.extra : 0), stop: l.stop + spent,
            soc: node.charge.map((ch, c) => (t0[c] + t >= ch.full ? 100 : ch.soc(t0[c] + t))),
            prev: l, charge: t,
          };
          if (!hopeless(x, 'leave')) add(leaving, x, early);
        }
      }
      ready = leaving;
      if (ready.length > width) {
        const pick = (value) => ready.map((l) => [value(l), l]).sort((a, b) => a[0] - b[0]).slice(0, width).map((x) => x[1]);
        const best = pick((l) => l.score + bounds.leave(i, l.soc));
        // With a deadline, also keep the ones that reach the ferry soonest.
        ready = [...new Set(early ? [...best, ...pick((l) => l.stop + toFerry.leave(i, l.soc))] : best)];
      }
    }

    for (const l of ready) {
      for (let j = i + 1; j <= last; j++) {
        const to = nodes[j];
        const e = legEnergy(node, to);
        const arrive = l.soc.map((v, c) => v - e * per[c]);
        if (arrive.every((v) => v >= to.min - EPS)) {
          // A charger just behind the start costs the drive back and forth.
          const back = i === 0 && to.minutes < node.minutes ? 2 * legMinutes(node, to) : 0;
          const x = { i: j, n: l.n, score: l.score + back, stop: l.stop + back, soc: arrive, prev: l, charge: 0 };
          if (j !== barrier || (x.stop <= ferryLimit + EPS && feasible(problem, j, arrive))) add(lists[j], x, early && j < barrier);
        }
        if (j === barrier) break;
      }
    }
  }
  return lists[last];
}

const least = (list, key) => list.reduce((m, l) => Math.min(m, l[key]), Infinity);

// Best route through the chargers, or null. minutesToQueue: time left until the ferry
// queue closes when the start time is fixed. Reaching the ferry comes before saving time.
function search(problem, soc, minutesToQueue) {
  const { nodes, barrier } = problem;
  const last = nodes.length - 1;
  if (!feasible(problem, 0, soc)) return null;
  let ferryLimit = 1e6, toFerry = null;
  if (minutesToQueue != null && barrier > 0) {
    toFerry = lowerBounds(problem, barrier, false);
    const spare = minutesToQueue - (nodes[barrier].minutes - nodes[0].minutes);
    const quick = least(sweep(problem, soc, barrier, toFerry, { width: 6, liking: false }), 'stop');
    const soonest = least(sweep(problem, soc, barrier, toFerry, { ceiling: Math.min(quick, 1e6), liking: false }), 'stop');
    ferryLimit = [spare - FERRY_MARGIN, spare].find((x) => soonest <= x + EPS) ?? soonest;
  }
  const bounds = lowerBounds(problem, last);
  let first = Infinity;
  for (let width = 6; width < 100 && first === Infinity; width *= 3) {
    first = least(sweep(problem, soc, last, bounds, { ferryLimit, toFerry, width }), 'score');
  }
  const ends = sweep(problem, soc, last, bounds, { ferryLimit, toFerry, ceiling: Math.min(first, 1e6) + FEWER_STOPS_WORTH });
  const quickest = least(ends, 'score');
  const good = ends.filter((l) => l.score <= quickest + FEWER_STOPS_WORTH + EPS);
  good.sort((a, b) => a.n - b.n || a.score - b.score);
  const path = [];
  for (let l = good[0]; l; l = l.prev) path.unshift(l);
  return path.length ? path : null;
}

// ---------- plain English ----------

const mins = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

function span(min) {
  if (min >= 36 * 60) return `${Math.round(min / 1440)} days`;
  const h = Math.floor(min / 60);
  if (!h) return mins(min);
  const m = min % 60;
  return `${h} ${h === 1 ? 'hour' : 'hours'}${m ? ` ${m} min` : ''}`;
}

function whyNot(route, cars, blocked, build, minArrive, minEnd) {
  const works = (o = {}) => {
    const cs = o.cars ?? cars;
    const pr = build(cs, o.blocked ?? blocked, o.minArrive ?? minArrive);
    return feasible(pr, 0, cs.map((c) => c.soc));
  };
  // Name the car that cannot do it alone, if there is one.
  const stuck = cars.filter((c) => !works({ cars: [c] }));
  const who = `The ${names((stuck.length ? stuck : cars).map((c) => CARS[c.id].name))}`;
  const start = `${who} cannot get through with the chargers and battery levels given.`;
  const help = [];

  if (blocked.size && works({ blocked: new Set() })) {
    const one = route.stations.filter((s) => blocked.has(s.id)
      && works({ blocked: new Set([...blocked].filter((b) => b !== s.id)) }));
    help.push(one.length
      ? `It works if ${one.slice(0, 3).map((s) => s.name).join(' or ')} can be used, so check if it is really out of order.`
      : 'It works if some of the chargers you marked as not working can be used.');
  }
  const need = [];
  for (const c of stuck.length ? stuck : cars) {
    for (let s = Math.ceil(c.soc + EPS); s <= 100; s++) {
      if (works({ cars: [{ ...c, soc: s }] })) { need.push(`the ${CARS[c.id].name} needs ${s}% and has ${Math.floor(c.soc)}%`); break; }
    }
  }
  if (need.length === (stuck.length || cars.length)) help.push(`Charge more before driving on: ${names(need)}.`);
  if (minArrive > 10 && works({ minArrive: 10 })) help.push('It also works if you accept reaching a charger with 10% left, but that leaves little in hand.');
  if (!help.length) {
    for (const f of [1.1, 1.2, 1.3, 1.4, 1.5]) {
      if (works({ cars: cars.map((c) => ({ ...c, range: c.range * f })) })) {
        help.push(`It would need about ${Math.round((f - 1) * 100)}% more range. Slower driving and less cabin heat can help.`);
        break;
      }
    }
  }
  if (!help.length) help.push('The distance between usable chargers is too long. Find another charger or call roadside help.');
  return [start, ...help].join(' ');
}

// Another charger the cars could limp to if this one is broken?
function hasBackup(route, stop, blocked, cars) {
  const { energyAt } = prepare(route);
  const side = afterFerry(route, stop.station);
  return route.stations.some((s) => s.id !== stop.station.id && !blocked.has(s.id)
    && afterFerry(route, s) === side && s.km >= stop.station.km - BEHIND_KM
    && cars.every((c) => stop.cars[c.id].from
      - Math.abs(energyAt(s.km) - energyAt(stop.station.km)) / c.range * 100 >= BACKUP_SOC));
}

// ---------- public ----------

const failed = (reason) => ({
  ok: false, reason, leaveAt: null, arriveAt: null, queueAt: null, spareMin: null,
  chargeMin: 0, driveMin: 0, stops: [], end: {}, atFerry: null, warnings: [],
});

const socs = (cars, list) => Object.fromEntries(cars.map((c, i) => [c.id, down1(list[i])]));

/**
 * Aims to reach every charger with 20% left. When that is impossible, or would cost the ferry, it tries 15%
 * and then 10% and says so. Without a start time it uses the group's own (route.startAt); if the ferry cannot
 * be reached from there, it works out how early they must leave instead.
 */
export function plan(routeId, options = {}) {
  if (options.minArrive != null) return planWith(routeId, options);
  const start = ROUTES[routeId]?.startAt;
  if (start && options.at == null && !options.fromKm) {
    const chosen = chosenStop(routeId, options, start);
    if (chosen) return chosen;
    const p = stepDown(routeId, { ...options, at: start });
    if (p.ok && p.spareMin >= 0) return p;
    const early = stepDown(routeId, options);
    if (!early.ok || early.leaveAt >= new Date(start)) return early;
    const time = new Date(start).toLocaleTimeString('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', minute: '2-digit' });
    return { ...early, warnings: [`Leaving at ${time} is too late with these batteries and chargers, so this plan leaves earlier.`, ...early.warnings] };
  }
  return stepDown(routeId, options);
}

// The group's own stops: first the whole set, then only the one before the ferry with free choice after it.
// Null when a stop is blocked or the plan would not work.
function chosenStop(routeId, options, at) {
  const route = ROUTES[routeId], set = route.groupStops, blocked = [...(options.blocked || [])];
  if (!set || blocked.includes(set[0])) return null;
  const without = (keep) => [...blocked, ...route.stations.filter((s) => !keep(s)).map((s) => s.id)];
  const works = (p) => p.ok && p.spareMin >= 0 && p.stops[0]?.station.id === set[0];
  // The other chargers were only set aside for the search, so "no other charger in reach" may be wrong here.
  const tidy = (p) => ({ ...p, warnings: p.warnings.filter((w) => !w.startsWith('There is no other charger')) });
  const all = planWith(routeId, { ...options, at, blocked: without((s) => set.includes(s.id)), minArrive: 15 });
  if (works(all)) return tidy(all);
  const only = { ...options, at, blocked: without((s) => s.id === set[0] || afterFerry(route, s)) };
  let p = stepDown(routeId, only);
  // With a long range the search skips the stop. Ask for more battery at the ferry so it is used.
  if (!works(p)) p = planWith(routeId, { ...only, minArrive: 20, minFirst: 35 });
  return works(p) ? tidy(p) : null;
}

function stepDown(routeId, options) {
  const good = (p) => p.spareMin == null || p.spareMin >= 0;
  let best = null, failure = null;
  // First lower the limit only until the first charger after the boat, then everywhere.
  for (const [minFirst, minArrive] of [[20, 20], [15, 20], [10, 20], [15, 15], [10, 10]]) {
    const p = planWith(routeId, { ...options, minFirst, minArrive });
    if (!p.ok) { failure ??= p; continue; }
    const r = { ...p, minFirst, minArrive };
    const low = Math.floor(Math.min(...p.stops.flatMap((s) => Object.values(s.cars).map((c) => c.from)), 20));
    if (minFirst < 20) r.warnings = [`This plan is tight: a car may reach a charger with only ${low}% left. Drive gently and keep the heating low.`, ...p.warnings];
    if (good(r)) return r;
    if (!best || r.spareMin > best.spareMin) best = r; // too late for the boat: lose as little time as possible
  }
  if (best) best.warnings = [...best.warnings].sort((x, y) => /miss the ferry/.test(y) - /miss the ferry/.test(x));
  return best ?? failure;
}

function planWith(routeId, options) {
  const { blocked = [], at = null, preferClever = true } = options;
  const minArrive = options.minArrive;
  const minEnd = options.minEnd ?? 20;
  const route = ROUTES[routeId];
  if (!route) return failed('We do not know that route.');
  const cars = (options.cars ?? []).map((c) => ({
    id: c.id, soc: c.soc == null || c.soc === '' ? NaN : Number(c.soc), range: c.range > 0 ? Number(c.range) : CARS[c.id]?.range,
  }));
  if (!cars.length) return failed('Choose at least one car.');
  if (cars.some((c) => !CARS[c.id])) return failed('We do not know that car.');
  if (cars.some((c) => !Number.isFinite(c.soc))) return failed('Enter the battery level for each car.');
  for (const c of cars) c.soc = clamp(c.soc, 0, 100);
  const given = at == null ? null : new Date(at);
  if (given && Number.isNaN(+given)) return failed('The start time is not valid.');

  const off = new Set(blocked);
  const from = clamp(Number(options.fromKm) || 0, 0, route.km);
  const ferry = route.ferry;
  const departs = ferry && +new Date(ferry.departs);
  const arrives = ferry && +new Date(ferry.arrives);
  const queueBy = ferry && +new Date(ferry.queueBy);
  // Standing at the harbour after departure means we are on the boat or already across.
  const past = !!ferry && (from > ferry.km || (from === ferry.km && given && +given >= departs));

  const build = (cs, blk, minA) => setup(route, cs, blk, from, past, minA, minEnd, preferClever, minA === minArrive ? options.minFirst : undefined);
  const problem = build(cars, off, minArrive);
  const { nodes } = problem;
  const start = nodes[0], end = nodes.at(-1);

  let path;
  if (from >= route.km) path = [{ i: 0, soc: cars.map((c) => c.soc) }, { i: nodes.length - 1, soc: cars.map((c) => c.soc), back: 0 }];
  else path = search(problem, cars.map((c) => c.soc), ferry && !past && given ? (queueBy - given) / MIN : null);
  if (!path) return failed(whyNot(route, cars, off, build, minArrive, minEnd));

  // Minutes from the start to the ferry queue.
  let clock = 0, toQueue = null, prev = start;
  for (const l of path.slice(1)) {
    const n = nodes[l.i];
    if (l.charge) { clock += n.fixed + l.charge; continue; }
    clock += legMinutes(prev, n);
    prev = n;
    if (n.type === 'ferry') { toQueue = clock; break; }
  }

  const warnings = [];
  let leave, queueAt = null, spareMin = null, shore = null;
  if (toQueue != null) {
    leave = given ? +given : Math.floor((queueBy - (FERRY_MARGIN + (route.ferry.extraMin ?? 0) + toQueue) * MIN) / MIN) * MIN;
    queueAt = leave + toQueue * MIN;
    spareMin = Math.floor((queueBy - queueAt) / MIN + EPS);
    shore = arrives + OFF_FERRY * MIN;
    if (spareMin < 0) {
      warnings.push(`You will miss the ferry check-in by ${span(-spareMin)}. Call the ferry company now.`);
      if (queueAt > departs) {
        // The booked boat has gone. Guess a later one so that the times still run forwards.
        shore = queueAt + (arrives - queueBy) + OFF_FERRY * MIN;
        warnings.push('Times after the ferry are a guess, because you would need a later boat.');
      }
    } else if (spareMin < FERRY_MARGIN) {
      warnings.push(`${spareMin < 1 ? 'No time' : 'Only ' + mins(spareMin)} to spare at the ferry. Do not add any stops.`);
    } else if (spareMin > 12 * 60) {
      warnings.push(`This start is ${span(spareMin)} before the ferry check-in. Check the date.`);
    }
  } else {
    leave = given ? +given : Date.now();
    if (ferry && from === ferry.km) leave = Math.max(leave, arrives + OFF_FERRY * MIN);
  }

  const stops = [];
  const cold = [];
  let now = leave, driveMin = 0, atFerry = null;
  prev = start;
  let arrived = null;
  for (const l of path.slice(1)) {
    const n = nodes[l.i];
    if (l.charge) {
      const minutes = n.fixed + l.charge;
      const byCar = {};
      cars.forEach((c, k) => {
        const full = Math.ceil(n.charge[k].full - n.charge[k].time(arrived[k]) - EPS);
        byCar[c.id] = { from: down1(arrived[k]), to: down1(l.soc[k]), minutes: Math.max(0, Math.min(l.charge, full)) };
      });
      stops.push({ station: n.st, arriveAt: new Date(now), leaveAt: new Date(now + minutes * MIN), minutes, cars: byCar });
      now += minutes * MIN;
      if (n.cold) cold.push(n.st.name);
      continue;
    }
    const d = legMinutes(prev, n);
    driveMin += d;
    now += d * MIN;
    prev = n;
    arrived = l.soc;
    if (n.type === 'ferry') { atFerry = socs(cars, l.soc); now = shore; }
  }

  // One line per kind of problem, however many stops it touches.
  const about = (list, text) => {
    if (list.length) warnings.push(text(list.length > 3 ? `${list.length} of the stops` : names([...new Set(list)]), list.length));
  };
  const which = (test) => stops.filter(test).map((s) => s.station.name);
  about(cold, (at) => `Charging at ${at} will be slow because the batteries are cold. The plan allows for this.`);
  if (cars.length > 1) {
    about(which((s) => s.station.plugs != null && s.station.plugs < cars.length),
      (at, n) => `There are not enough plugs for ${cars.length} cars at ${at}. You may have to take turns ${n > 1 ? 'at each' : 'there'}, which takes longer.`);
    about(which((s) => s.station.plugs == null), (at) => `We do not know how many plugs there are at ${at}. You may have to take turns.`);
  }
  if (preferClever) {
    about(which((s) => s.station.clever === false), (at) => `No suitable Clever charger fits the plan at ${at}, so another company is used there.`);
    about(which((s) => s.station.clever == null), (at) => `We could not confirm that Clever works at ${at}. No confirmed Clever charger fits there.`);
  }
  about(which((s) => !(s.station.kw > 0)), (at) => `We do not know how fast the charging is at ${at}, so the time there is a guess.`);
  about(which((s) => !hasBackup(route, s, off, cars)),
    (at) => `There is no other charger in reach if you cannot charge at ${at}. Check the charging app before you drive there.`);

  return {
    ok: true, reason: null,
    leaveAt: new Date(leave), arriveAt: new Date(now), queueAt: queueAt == null ? null : new Date(queueAt), spareMin,
    chargeMin: Math.round(stops.reduce((a, s) => a + s.minutes, 0)), driveMin: Math.round(driveMin),
    stops, end: socs(cars, path.at(-1).soc), atFerry, warnings,
  };
}

export function nextChargers(routeId, { km = 0, carId, range, soc, blocked = [] } = {}) {
  const route = ROUTES[routeId];
  if (!route) return [];
  const { energyAt } = prepare(route);
  const reach = range > 0 ? Number(range) : CARS[carId]?.range;
  const here = clamp(Number(km) || 0, 0, route.km);
  const past = !!route.ferry && here > route.ferry.km;
  const off = new Set(blocked);
  return route.stations
    .filter((s) => !off.has(s.id) && afterFerry(route, s) === past && s.km >= here - BEHIND_KM)
    .map((station) => {
      const left = Number(soc) - Math.abs(energyAt(station.km) - energyAt(here)) / reach * 100;
      return { station, distanceKm: r1(station.km - here), arriveSoc: Math.max(0, down1(left)), safe: left >= SAFE_SOC - EPS };
    })
    .sort((a, b) => Math.abs(a.distanceKm) - Math.abs(b.distanceKm));
}

/**
 * "We need to charge": ranks the chargers the cars can reach from here, best first.
 * For each one it plans the rest of the trip, so the order follows when they would arrive, with a push towards
 * Clever, enough plugs, a safe battery level and catching the ferry. Never knows if a plug is free right now.
 * Returns [{ station, distanceKm, afterFerry, cars: { id: { from, to } }, at, minutes, arriveAt, spareMin, safe }].
 */
export function bestChargers(routeId, { cars: input = [], km = 0, at = null, blocked = [], preferClever = true, limit = 6 } = {}) {
  const route = ROUTES[routeId];
  if (!route || !input.length) return [];
  const { energyAt, minAt } = prepare(route);
  const cars = input.map((c) => ({ id: c.id, soc: Number(c.soc), range: c.range > 0 ? Number(c.range) : CARS[c.id]?.range }));
  if (cars.some((c) => !CARS[c.id] || !(c.soc >= 0) || !(c.range > 0))) return [];
  const here = clamp(Number(km) || 0, 0, route.km), now = +new Date(at ?? Date.now()), off = new Set(blocked);
  const ferry = route.ferry, past = !!ferry && here > ferry.km;

  const near = route.stations
    .filter((s) => !off.has(s.id) && (!past || afterFerry(route, s)) && s.km >= here - BEHIND_KM)
    .map((station) => {
      const after = afterFerry(route, station) && !past;
      const left = cars.map((c) => c.soc - Math.abs(energyAt(station.km) - energyAt(here)) / c.range * 100);
      const low = Math.min(...left), dist = station.km - here;
      // Turning round on a motorway costs the way back, the same way again, and finding an exit.
      const drive = dist < -AT_CHARGER_KM ? 2 * (minAt(here) - minAt(station.km)) + 10 : 0;
      const there = after
        ? Math.max(now + (minAt(ferry.km) - minAt(here)) * MIN, +new Date(ferry.arrives) + OFF_FERRY * MIN) + (minAt(station.km) - minAt(ferry.km)) * MIN
        : now + Math.abs(minAt(station.km) - minAt(here)) * MIN;
      const plugs = typeof station.plugs === 'number' ? station.plugs : null;
      const risk = (preferClever && station.clever !== true ? CLEVER_WORTH : 0)
        + (plugs == null ? 8 : plugs < 5 ? 10 : plugs < 7 ? 5 : 0) + (low < 10 ? 60 : low < 15 ? 15 : 0) + drive + Math.abs(dist) * 0.1;
      const kw = station.kw > 0 ? station.kw : UNKNOWN_KW;
      const chargers = cars.map((c) => charger(CARS[c.id], kw, isCold(route, station) ? COLD_SPEED : 1));
      const extra = STOP_OVERHEAD + (station.detourMin ?? UNKNOWN_DETOUR);
      const quick = Math.max(...chargers.map((ch, i) => ch.time(Math.min(100, Math.max(0, left[i]) + 40)) - ch.time(Math.max(0, left[i]))));
      return { station, after, left, low, dist, there, risk, chargers, extra, rough: risk + quick + extra };
    })
    .filter((o) => o.low >= 3 && o.low < 80)
    .sort((a, b) => a.rough - b.rough);
  // Before the boat, always weigh up waiting until Norway too: it may be what saves the ferry.
  const wait = near.find((o) => o.after), short = near.slice(0, limit);
  if (wait && !short.includes(wait)) short[short.length - 1] = wait;

  return short.map((o) => {
    const id = o.station.id, start = { cars: cars.map((c, i) => ({ ...c, soc: o.left[i] })), fromKm: o.station.km, at: o.there, blocked, preferClever };
    // Right at the harbour the km is the same on both sides, so step just past the ferry.
    if (o.after && o.station.km <= ferry.km) start.fromKm = ferry.km + 0.05;
    let p = plan(routeId, start), to, minutes;
    if (p.ok && p.stops[0]?.station.id === id) {
      to = cars.map((c) => p.stops[0].cars[c.id].to); minutes = p.stops[0].minutes;
    } else {
      // The planner would drive on, but they asked to charge: fill the emptier car to 80%.
      const time = Math.max(...o.chargers.map((ch, i) => Math.max(0, ch.time(Math.max(80, o.left[i])) - ch.time(o.left[i]))));
      to = o.chargers.map((ch, i) => Math.min(100, ch.soc(ch.time(o.left[i]) + time))); minutes = time + o.extra;
      p = plan(routeId, { ...start, cars: cars.map((c, i) => ({ ...c, soc: to[i] })), at: o.there + minutes * MIN, blocked: [...blocked, id] });
    }
    // For a charger across the water: the time in hand if they drive straight to the boat.
    const spareMin = o.after ? Math.floor((+new Date(ferry.queueBy) - now) / MIN - (minAt(ferry.km) - minAt(here)) + EPS) : p.ok ? p.spareMin : null, late = spareMin != null && spareMin < 0;
    return {
      station: o.station, distanceKm: r1(o.dist), afterFerry: o.after, at: new Date(o.there), minutes: Math.round(minutes),
      cars: Object.fromEntries(cars.map((c, i) => [c.id, { from: down1(o.left[i]), to: down1(to[i]) }])),
      arriveAt: p.ok ? p.arriveAt : null, spareMin, safe: o.low >= SAFE_SOC - EPS,
      score: (p.ok ? +p.arriveAt / MIN : now / MIN + 5000) + o.risk + (late ? 1000 - spareMin : 0),
    };
  }).sort((a, b) => a.score - b.score).map(({ score, ...o }) => o);
}
