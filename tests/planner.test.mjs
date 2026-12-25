import test from 'node:test';
import assert from 'node:assert/strict';
import { CARS, ROUTES, plan, nextChargers, bestChargers } from '../js/planner.js';

// Most tests check the free search for the best leaving time; the group's own start has its own tests at the end.
const START = ROUTES.out.startAt;
delete ROUTES.out.startAt;

const MIN = 60000;
const st = (id, km, x = {}) => ({
  id, name: `Charger ${id}`, operator: 'Test', lat: 55 + km / 200, lng: 10, km, detourMin: 3, kw: 150, plugs: 6,
  clever: true, price: null, currency: null, use: '', checked: null, source: null, ...x,
});

// Small made-up routes, so these tests do not depend on the real data.
const OUT = {
  id: 'out', title: 'Test out', km: 700, from: 'A', to: 'B',
  segments: [
    { kmStart: 0, kmEnd: 200, hours: 2, climb: 1, line: [[55, 10], [57, 10]] },
    { kmStart: 200, kmEnd: 450, hours: 3, climb: 1.05, line: [[58, 12], [59, 12]] },
    { kmStart: 450, kmEnd: 700, hours: 3.5, climb: 1.2, line: [[59, 12], [61, 12]] },
  ],
  ferry: {
    km: 200, name: 'Test boat', departs: '2026-12-26T14:00:00+01:00', arrives: '2026-12-26T17:30:00+01:00',
    queueBy: '2026-12-26T13:15:00+01:00', note: '',
  },
  stations: [
    st('p40', 40), st('p90', 90), st('p130', 130, { kw: 300 }), st('p131', 131, { plugs: 2 }), st('p185', 185),
    st('h1', 200, { lat: 57, lng: 10 }), st('h2', 200, { lat: 58, lng: 12 }),
    st('s215', 215), st('s260', 260, { kw: 300 }), st('s300', 300), st('s345', 345, { plugs: 1 }), st('s390', 390),
    st('s391', 391, { plugs: 20 }), st('s440', 440), st('s490', 490, { kw: 300 }), st('s540', 540), st('s580', 580),
    st('s620', 620, { kw: 50 }), st('s660', 660), st('s690', 690, { kw: 22 }),
  ],
};
const HOME = {
  ...OUT, id: 'home', title: 'Test home',
  segments: OUT.segments.map((s, i) => ({ ...s, climb: [0.9, 1, 1.05][i] })),
};
ROUTES.fixOut = OUT;
ROUTES.fixHome = HOME;

const two = (soc = 100, soc2 = soc) => [{ id: 'xc40', range: 230, soc }, { id: 'id4', range: 260, soc: soc2 }];
const REAL = ['out', 'home'];
const ALL = ['fixOut', 'fixHome', ...REAL];

// ---- independent recalculation, sharing nothing with the planner ----

function sum(route, a, b, f) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  let t = 0;
  for (const s of route.segments) {
    const part = Math.max(0, Math.min(hi, s.kmEnd) - Math.max(lo, s.kmStart));
    if (part) t += part * f(s);
  }
  return t;
}
const energy = (route, a, b) => sum(route, a, b, (s) => s.climb);
const minutes = (route, a, b) => sum(route, a, b, (s) => s.hours * 60 / (s.kmEnd - s.kmStart));

// Charge in tiny steps of time.
function chargeFor(id, from, mins, kw, speed) {
  const { curve, kwh } = CARS[id];
  let soc = from;
  const dt = 0.02;
  for (let t = 0; t < mins - 1e-9 && soc < 100; t += dt) {
    let p = curve[0][1];
    for (const [level, power] of curve) if (soc >= level - 1e-9) p = power;
    soc += Math.min(p, kw ?? 50) * speed * dt / 60 / kwh * 100;
  }
  return Math.min(100, soc);
}

function harbourSide(route, s) {
  if (s.km !== route.ferry.km) return s.km > route.ferry.km;
  const d = (p) => Math.hypot(s.lat - p[0], (s.lng - p[1]) * 0.55);
  const before = route.segments.filter((g) => g.kmEnd <= route.ferry.km).at(-1);
  const after = route.segments.find((g) => g.kmStart >= route.ferry.km);
  return d(after.line[0]) < d(before.line.at(-1));
}

function check(routeId, opt, res) {
  const route = ROUTES[routeId];
  const { cars, blocked = [], fromKm = 0, minArrive = res.minArrive ?? 20, minEnd = 20 } = opt;
  if (res.ok && opt.minArrive == null && res.minFirst < 20) assert.match(res.warnings.join(" "), /This plan is tight/);
  const ctx = `${routeId} ${JSON.stringify(opt)}`;
  // The lower limit may only be used up to the first charger after the boat.
  const low = (km, min) => (res.minFirst != null && fromKm <= route.ferry.km && km <= route.ferry.km + 15 ? res.minFirst : min);
  for (const k of ['ok', 'reason', 'leaveAt', 'arriveAt', 'queueAt', 'spareMin', 'chargeMin', 'driveMin', 'stops', 'end', 'atFerry', 'warnings']) {
    assert.ok(k in res, `missing ${k}`);
  }
  for (const w of res.warnings) { assert.ok(w.length < 220, w); assert.ok(!/—|undefined|NaN|null/.test(w), w); }
  if (!res.ok) {
    assert.ok(res.reason.length > 20 && !/—|undefined|NaN|null/.test(res.reason), res.reason);
    return;
  }
  const past = fromKm > route.ferry.km;
  let km = fromKm, now = +res.leaveAt, crossed = past, drive = 0;
  const soc = Object.fromEntries(cars.map((c) => [c.id, c.soc]));
  const go = (to, min) => {
    const m = minutes(route, km, to);
    drive += m; now += m * MIN;
    for (const c of cars) {
      soc[c.id] -= energy(route, km, to) / c.range * 100;
      const need = low(to, min);
      // 0.11 because the plan shows levels rounded down to one decimal.
      assert.ok(soc[c.id] >= need - 0.11, `${c.id} at km ${to} has ${soc[c.id]}, needs ${need}: ${ctx}`);
    }
    km = to;
  };
  const ferry = () => {
    go(route.ferry.km, minArrive);
    for (const c of cars) assert.ok(Math.abs(res.atFerry[c.id] - soc[c.id]) < 0.3, ctx);
    assert.ok(Math.abs(now - res.queueAt) < 2000, ctx);
    const late = now > +new Date(route.ferry.departs);
    assert.ok(Math.abs(res.spareMin - (new Date(route.ferry.queueBy) - now) / MIN) <= 1.01, ctx);
    if (!late) now = +new Date(route.ferry.arrives) + 20 * MIN;
    crossed = true;
    return late;
  };
  let late = false;
  for (const s of res.stops) {
    assert.ok(!blocked.includes(s.station.id), 'blocked charger used');
    assert.ok(s.station.km >= fromKm - 1, ctx);
    if (!crossed && harbourSide(route, s.station)) late = ferry();
    assert.equal(harbourSide(route, s.station), crossed, `wrong side of the ferry: ${ctx}`);
    go(s.station.km, minArrive);
    if (!late) assert.ok(Math.abs(now - s.arriveAt) < 2000, `arrival time: ${ctx}`);
    assert.ok(Math.abs((s.leaveAt - s.arriveAt) / MIN - s.minutes) < 0.01, ctx);
    now += s.minutes * MIN;
    const after = harbourSide(route, s.station);
    const cold = after ? s.station.km - route.ferry.km < 40 : route.id === 'home' && s.station.km < 40;
    const plugged = s.minutes - 5 - (s.station.detourMin ?? 5);
    assert.ok(plugged > 0, ctx);
    for (const c of cars) {
      const got = s.cars[c.id];
      assert.ok(Math.abs(got.from - soc[c.id]) < 0.3, `${got.from} vs ${soc[c.id]} ${ctx}`);
      assert.ok(got.minutes <= plugged + 0.01, ctx);
      const real = chargeFor(c.id, soc[c.id], plugged, s.station.kw, cold ? 0.55 : 1);
      assert.ok(Math.abs(real - got.to) < 0.6, `charged to ${got.to}, expected ${real}: ${ctx}`);
      soc[c.id] = got.to; // rounded down, so errors do not add up in our favour
    }
  }
  if (!crossed) late = ferry();
  go(route.km, minEnd);
  for (const c of cars) assert.ok(Math.abs(res.end[c.id] - soc[c.id]) < 0.3, ctx);
  if (!late) assert.ok(Math.abs(now - res.arriveAt) < 2000, ctx);
  assert.ok(Math.abs(drive - res.driveMin) <= 1, `${drive} ${res.driveMin}`);
  assert.ok(Math.abs(res.stops.reduce((a, s) => a + s.minutes, 0) - res.chargeMin) <= 1);
  let t = +res.leaveAt;
  for (const s of res.stops) { assert.ok(+s.arriveAt >= t - 1, `time runs backwards: ${ctx}`); t = +s.leaveAt; }
  assert.ok(+res.arriveAt >= t - 1, `arrives before last stop: ${ctx}`);
  if (past) { assert.equal(res.queueAt, null); assert.equal(res.spareMin, null); assert.equal(res.atFerry, null); }
}
const run = (id, opt) => { const r = plan(id, opt); check(id, opt, r); return r; };

// ---- tests ----

for (const id of ALL) {
  test(`${id}: route data is usable`, () => {
    const r = ROUTES[id];
    let km = 0;
    for (const s of [...r.segments].sort((a, b) => a.kmStart - b.kmStart)) {
      assert.ok(Math.abs(s.kmStart - km) < 0.01, `gap at ${km}`);
      assert.ok(s.hours > 0 && s.climb > 0.5 && s.climb < 2);
      km = s.kmEnd;
    }
    assert.ok(Math.abs(km - r.km) < 0.01, `segments end at ${km}, route is ${r.km}`);
    assert.ok(r.segments.some((s) => s.kmEnd === r.ferry.km), 'a segment must end at the ferry');
    assert.ok(new Date(r.ferry.queueBy) < new Date(r.ferry.departs) && new Date(r.ferry.departs) < new Date(r.ferry.arrives));
    assert.equal(new Set(r.stations.map((s) => s.id)).size, r.stations.length, 'duplicate ids');
    for (const s of r.stations) assert.ok(s.km >= 0 && s.km <= r.km, s.id);
  });

  test(`${id}: full cars reach the end, with time in hand at the ferry`, () => {
    const r = run(id, { cars: two() });
    assert.ok(r.ok, r.reason);
    assert.equal(r.spareMin, 15 + (ROUTES[id].ferry.extraMin ?? 0));
  });

  test(`${id}: losing any chosen charger gives a new plan or a reason`, () => {
    const base = run(id, { cars: two() });
    for (const s of base.stops) {
      const r = run(id, { cars: two(), blocked: [s.station.id] });
      if (r.ok) {
        const taste = (x) => x.chargeMin + x.stops.filter((y) => y.station.clever !== true).length * 12;
        assert.ok(taste(r) >= taste(base) - 8, 'cannot get much better by losing a charger');
      }
      else assert.ok(r.reason.includes(s.station.name), r.reason);
    }
    const all = run(id, { cars: two(), blocked: ROUTES[id].stations.map((s) => s.id) });
    assert.equal(all.ok, false);
    assert.match(all.reason, /marked as not working/);
  });

  test(`${id}: losing every charger within 12 km of a stop`, () => {
    for (const s of run(id, { cars: two() }).stops) {
      run(id, { cars: two(), blocked: ROUTES[id].stations.filter((x) => Math.abs(x.km - s.station.km) <= 12).map((x) => x.id) });
    }
  });

  test(`${id}: short winter range`, () => {
    for (const range of [150, 170, 190]) {
      const cars = two().map((c) => ({ ...c, range }));
      const r = run(id, { cars });
      if (r.ok) assert.ok(r.stops.length >= plan(id, { cars: two() }).stops.length);
    }
  });

  test(`${id}: start mid-route with low battery`, () => {
    const route = ROUTES[id];
    let worked = 0;
    for (let km = 5; km < route.km; km += 17) {
      for (const soc of [18, 30, 55]) if (run(id, { cars: two(soc, soc + 5), fromKm: km, at: route.ferry.departs }).ok) worked++;
    }
    assert.ok(worked > 5);
  });

  test(`${id}: one car is never slower than two`, () => {
    const both = run(id, { cars: two(), preferClever: false });
    for (const c of two()) {
      const one = run(id, { cars: [c], preferClever: false });
      assert.ok(one.ok);
      assert.ok(one.chargeMin <= both.chargeMin + 6);
      assert.deepEqual(Object.keys(one.end), [c.id]);
    }
  });

  test(`${id}: fixed start times, early, late and on the wrong day`, () => {
    const route = ROUTES[id];
    const base = plan(id, { cars: two() });
    const shift = (h) => new Date(+base.leaveAt + h * 3600000);
    assert.ok(run(id, { cars: two(), at: shift(-1) }).spareMin >= 60);
    let tight = 0;
    for (let m = 5; m <= 60 + (route.ferry.extraMin ?? 0); m += 5) {
      const r = run(id, { cars: two(), at: shift(m / 60) });
      assert.equal(r.spareMin >= 0 && r.spareMin < 15, /to spare/.test(r.warnings.join(' ')));
      if (r.spareMin >= 0 && r.spareMin < 15) tight++;
    }
    assert.ok(tight, 'no tight case seen');
    const late = run(id, { cars: two(), at: shift(2) });
    assert.ok(late.ok && late.spareMin < 0);
    assert.match(late.warnings[0], /miss the ferry/);
    for (const d of [-24 * 40, -24 * 5, 24 * 3, 24 * 400]) {
      const r = run(id, { cars: two(), at: shift(d) });
      assert.ok(r.ok);
      assert.ok(r.arriveAt > r.leaveAt && r.arriveAt >= r.queueAt);
      assert.match(r.warnings.join(' '), d < 0 ? /Check the date/ : /miss the ferry/);
    }
    // Text, number and Date all work.
    assert.equal(+plan(id, { cars: two(), at: +shift(-1) }).arriveAt, +plan(id, { cars: two(), at: shift(-1).toISOString() }).arriveAt);
    assert.equal(+run(id, { cars: two(60), fromKm: route.ferry.km + 1, at: '2026-12-26T18:00:00+01:00' }).leaveAt, Date.parse('2026-12-26T18:00:00+01:00'));
  });

  test(`${id}: random cases hold up and are fast`, () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const route = ROUTES[id];
    const queue = Date.parse(route.ferry.queueBy);
    let ok = 0, worst = 0;
    for (let i = 0; i < 250; i++) {
      const opt = {
        cars: two(10 + rnd() * 90, 10 + rnd() * 90).map((c) => ({ ...c, range: 140 + rnd() * 200 })).slice(rnd() < 0.3 ? 1 : 0),
        blocked: route.stations.filter(() => rnd() < 0.2).map((s) => s.id),
        fromKm: rnd() < 0.4 ? 0 : rnd() * route.km,
        at: rnd() < 0.4 ? null : new Date(queue + (rnd() * 20 - 14) * 3600000),
        preferClever: rnd() < 0.7,
        minArrive: [10, 15, 20][Math.floor(rnd() * 3)], minEnd: [10, 20, 30][Math.floor(rnd() * 3)],
      };
      const t = performance.now();
      const res = plan(id, opt);
      worst = Math.max(worst, performance.now() - t);
      check(id, opt, res);
      if (res.ok) ok++;
      else assert.equal(canDo(route, opt), false, `said no but it is possible: ${JSON.stringify(opt)}`);
    }
    assert.ok(ok > 40, `only ${ok} worked`);
    console.log(`${id}: ${ok}/250 random cases possible, slowest ${worst.toFixed(1)} ms`);
    assert.ok(worst < 150, `slowest ${worst} ms`);
  });

  test(`${id}: next chargers`, () => {
    const route = ROUTES[id];
    for (let km = 0; km <= route.km; km += 13) {
      const list = nextChargers(id, { km, carId: 'xc40', range: 230, soc: 50, blocked: [route.stations[0].id] });
      let d = 0;
      for (const n of list) {
        assert.notEqual(n.station.id, route.stations[0].id);
        assert.equal(harbourSide(route, n.station), km > route.ferry.km, 'across the ferry');
        assert.ok(n.distanceKm >= -25 && Math.abs(n.distanceKm) >= d);
        d = Math.abs(n.distanceKm);
        const left = 50 - energy(route, km, n.station.km) / 230 * 100;
        assert.ok(Math.abs(Math.max(0, left) - n.arriveSoc) < 0.11);
        assert.equal(n.safe, left >= 10);
      }
    }
  });
}

// Simple yes or no: stop everywhere reachable and fill up.
function canDo(route, { cars, blocked = [], fromKm = 0, minArrive = 20, minEnd = 20 }) {
  const past = fromKm > route.ferry.km;
  let km = fromKm;
  let soc = cars.map((c) => c.soc);
  const at = (to) => soc.map((s, i) => s - energy(route, km, to) / cars[i].range * 100);
  const all = route.stations.filter((s) => !blocked.includes(s.id) && s.km >= fromKm - 1 && (!past || harbourSide(route, s)));
  const by = (side) => all.filter((s) => harbourSide(route, s) === side).sort((a, b) => a.km - b.km);
  const visit = (list) => { for (const s of list) if (at(s.km).every((v) => v >= minArrive)) { km = s.km; soc = soc.map(() => 100); } };
  if (!past) { visit(by(false)); if (!at(route.ferry.km).every((v) => v >= minArrive)) return false; }
  visit(by(true));
  return at(route.km).every((v) => v >= minEnd);
}

test('close to the true best: compared with trying every minute at every stop', () => {
  const route = {
    ...OUT, id: 'out', km: 560,
    segments: [{ kmStart: 0, kmEnd: 100, hours: 1, climb: 1, line: [[55, 10], [56, 10]] }, { kmStart: 100, kmEnd: 560, hours: 5, climb: 1.05, line: [[58, 12], [60, 12]] }],
    ferry: { ...OUT.ferry, km: 100 },
    stations: [st('a', 60, { kw: 100 }), st('b', 125, { kw: 300 }), st('c', 190, { kw: 150, detourMin: 6 }), st('d', 250, { kw: 50 }), st('e', 330, { kw: 300, detourMin: 1 }), st('f', 420, { kw: 150 })],
  };
  ROUTES.small = route;
  for (const cars of [two(), two(80, 95), two(100, 60), two().slice(0, 1), two(70).slice(1), two().map((c) => ({ ...c, range: c.range * 0.85 }))]) {
    const res = run('small', { cars });
    assert.ok(res.ok, res.reason);
    const S = route.stations;
    const table = (id, s) => { // battery after each whole minute from each half percent, worked out once
      const cold = s.km >= 100 && s.km < 140 ? 0.55 : 1;
      const cum = [0];
      for (let p = 0; p < 1000; p++) {
        let kw = CARS[id].curve[0][1];
        for (const [l, k] of CARS[id].curve) if (p / 10 >= l) kw = k;
        cum.push(cum[p] + 0.001 * CARS[id].kwh / (Math.min(kw, s.kw) * cold) * 60);
      }
      return (soc, t) => {
        const goal = cum[Math.floor(soc * 10)] + t;
        let lo = 0, hi = 1000;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= goal) lo = m; else hi = m - 1; }
        return Math.min(100, lo / 10 + 0.1);
      };
    };
    const charge = S.map((s) => cars.map((c) => table(c.id, s)));
    let best = Infinity;
    const go = (km, soc, i, used, left) => {
      const at = (to) => soc.map((v, k) => v - energy(route, km, to) / cars[k].range * 100);
      if ((km >= 100 || at(100).every((v) => v >= res.minArrive)) && at(560).every((v) => v >= 20)) { best = Math.min(best, used); return; }
      if (!left) return;
      for (let j = i; j < S.length; j++) {
        if (km < 100 && S[j].km > 100 && !at(100).every((v) => v >= res.minArrive)) break;
        const a = at(S[j].km);
        if (!a.every((v) => v >= res.minArrive)) break;
        for (let t = 2; used + 5 + S[j].detourMin + t < best && t <= 130; t += 2) {
          go(S[j].km, a.map((v, k) => charge[j][k](v, t)), j + 1, used + 5 + S[j].detourMin + t, left - 1);
        }
      }
    };
    go(0, cars.map((c) => c.soc), 0, 0, Math.min(3, res.stops.length));
    assert.ok(res.chargeMin <= best + 6, `planner ${res.chargeMin}, best found ${best}`);
  }
});

test('moves charging to after the boat when that is what saves the ferry', () => {
  const cars = two(75, 80);
  const base = plan('fixOut', { cars });
  let saved = 0;
  for (let m = 16; m < 60; m++) {
    const r = run('fixOut', { cars, at: new Date(+base.leaveAt + m * MIN) });
    if (r.spareMin < 0) break;
    saved++;
    assert.ok(r.chargeMin >= base.chargeMin - 6);
  }
  assert.ok(saved, 'the time-saving plan would have missed the boat, this one should not');
});

test('home chargers are warm, a parked car at the cabin is not', () => {
  const slow = (r) => r.warnings.filter((w) => w.includes('slow because')).join(' ');
  for (const [name, route] of [['fixWarm', OUT], ['fixCold', HOME]]) {
    // One early charger before the ferry, so it has to be used.
    ROUTES[name] = { ...route, stations: [st('early', 20), ...route.stations.filter((s) => s.km > 200 || s.id === 'p90')] };
    const r = run(name, { cars: two(40) });
    assert.ok(r.ok, r.reason);
    assert.equal(r.stops[0].station.id, 'early');
    assert.equal(slow(r).includes('Charger early'), name === 'fixCold');
  }
});

test('parked at a charger just passed on the map still counts', () => {
  const r = run('fixOut', { cars: two(17), fromKm: 300.6, at: '2026-12-26T19:00:00+01:00' });
  assert.ok(r.ok, r.reason);
  assert.equal(r.stops[0].station.id, 's300');
});

test('Clever comes first unless it is clearly slower', () => {
  const mixed = (id, extra) => {
    ROUTES[id] = { ...OUT, stations: OUT.stations.flatMap((s) => [{ ...s, clever: false }, { ...s, id: `${s.id}c`, name: `Clever ${s.id}`, clever: true, detourMin: 3 + extra }]) };
    return id;
  };
  const count = (r) => r.stops.filter((s) => s.station.clever).length;
  const near = run(mixed('cleverNear', 6), { cars: two() });
  assert.equal(count(near), near.stops.length);
  assert.doesNotMatch(near.warnings.join(' '), /Clever charger/);
  const off = run('cleverNear', { cars: two(), preferClever: false });
  assert.equal(count(off), 0);
  assert.ok(off.chargeMin < near.chargeMin);
  assert.doesNotMatch(off.warnings.join(' '), /Clever charger/);
  const far = run(mixed('cleverFar', 25), { cars: two() });
  assert.equal(count(far), 0);
  assert.match(far.warnings.join(' '), /No suitable Clever charger/);
  // The recheck in run() proves the 12 minutes are never in the times. At most it trades a stop for a longer one.
  assert.ok(far.chargeMin >= off.chargeMin && far.chargeMin <= off.chargeMin + 17);
});

test('Clever never costs the ferry', () => {
  let switched = 0;
  const { queueBy } = OUT.ferry;
  ROUTES.cleverRush = { ...OUT, stations: OUT.stations.flatMap((s) => [{ ...s, clever: false }, { ...s, id: `${s.id}c`, clever: true, detourMin: 12 }]) };
  for (let m = 120; m < 200; m += 2) {
    const opt = { cars: two(75), at: new Date(Date.parse(queueBy) - m * MIN) };
    const a = run('cleverRush', opt), b = run('cleverRush', { ...opt, preferClever: false });
    // Same ferry outcome with and without the preference.
    const grade = (r) => (r.spareMin >= 15 ? 2 : r.spareMin >= 0 ? 1 : 0);
    assert.equal(grade(a), grade(b), `${m} min before: ${a.spareMin} vs ${b.spareMin}`);
    if (!grade(a)) assert.equal(a.spareMin, b.spareMin);
    const pre = (r) => r.stops.find((s) => s.station.km <= 200)?.station.clever;
    if (pre(a) === false) switched++;
  }
  assert.ok(switched, 'should give up Clever when the ferry is at risk');
});

test('few plugs and unknown values are pointed out', () => {
  ROUTES.few = { ...OUT, stations: OUT.stations.map((s) => ({ ...s, plugs: 1 })) };
  assert.match(run('few', { cars: two() }).warnings.join(' '), /not enough plugs for 2 cars/);
  assert.doesNotMatch(run('few', { cars: two().slice(1) }).warnings.join(' '), /plug/);
  ROUTES.vague = { ...OUT, stations: OUT.stations.map((s) => ({ ...s, plugs: null, kw: null, detourMin: null })) };
  const v = run('vague', { cars: two() });
  assert.ok(v.ok);
  assert.match(v.warnings.join(' '), /do not know how fast/);
});

test('the reason says what would help', () => {
  const low = plan('fixOut', { cars: two(20, 90), minArrive: 15 });
  assert.equal(low.ok, false);
  assert.match(low.reason, /Volvo XC40.*needs \d+% and has 20%/);
  ROUTES.bare = { ...OUT, stations: [] };
  assert.match(plan('bare', { cars: two() }).reason, /too long|more range/);
});

test('bad input gives a reason, not a crash', () => {
  assert.equal(plan('nope', { cars: two() }).ok, false);
  assert.equal(plan('fixOut').ok, false);
  assert.equal(plan('fixOut', { cars: [{ id: 'tesla', range: 1, soc: 1 }] }).ok, false);
  assert.equal(plan('fixOut', { cars: [{ id: 'id4', range: 260, soc: '' }] }).ok, false);
  assert.equal(plan('fixOut', { cars: two(), at: 'soon' }).ok, false);
  assert.ok(plan('fixOut', { cars: [{ id: 'id4', soc: 100 }] }).ok);
  const end = plan('fixOut', { cars: two(12), fromKm: 700, at: '2026-12-26T23:00:00+01:00' });
  assert.ok(end.ok && !end.stops.length);
  assert.deepEqual(nextChargers('nope', {}), []);
});

test('steps down from 20% with a warning when a car is already low', () => {
  const r = ROUTES.out, first = plan('out', { cars: [{ id: 'xc40', range: 230, soc: 100 }] }).stops[0].station;
  const p = plan('out', { cars: [{ id: 'xc40', range: 230, soc: 17 }], blocked: [first.id], fromKm: first.km, at: new Date('2026-12-26T05:50:00+01:00') });
  assert.ok(r && p.ok, p.reason);
  assert.match(p.warnings[0], /only 1\d% left/);
});

test('the 04:15 start: one stop at Clever Nørresundby, and another plan when that stop is out', () => {
  ROUTES.out.startAt = START;
  try {
    const p = plan('out', { cars: two() });
    assert.equal(+p.leaveAt, +new Date(START));
    assert.ok(p.ok && p.spareMin >= 0, `spare ${p.spareMin}`);
    const before = p.stops.filter((s) => s.station.km < ROUTES.out.ferry.km).map((s) => s.station.id);
    assert.deepEqual(before, ['out-clever-norresundby']);
    assert.deepEqual(p.stops.map((s) => s.station.id), ROUTES.out.groupStops, 'three stops in all');
    assert.ok(p.spareMin >= 10, `only ${p.spareMin} minutes at the ferry`);
    assert.ok(p.stops.every((s) => Object.values(s.cars).every((c) => c.from >= 15)));
    const far = plan('out', { cars: [{ id: 'xc40', range: 253, soc: 100 }, { id: 'id4', range: 253, soc: 100 }] });
    assert.equal(far.stops[0].station.id, 'out-clever-norresundby', 'a longer range keeps the chosen stop');
    // Any charger can be out of order and the group must still make the ferry.
    for (const s of p.stops) {
      const q = plan('out', { cars: two(), blocked: [s.station.id] });
      assert.ok(q.ok && q.spareMin >= 0, s.station.name);
      assert.ok(q.stops.every((x) => x.station.id !== s.station.id));
    }
    const low = plan('out', { cars: two(20, 20) });
    assert.ok(low.ok && low.leaveAt < new Date(START) && low.spareMin >= 0);
    assert.match(low.warnings[0], /04:15 is too late/);
  } finally { delete ROUTES.out.startAt; }
});

/* ---------- "We need to charge" ---------- */
const pair = (a, b) => [{ id: 'xc40', soc: a }, { id: 'id4', soc: b }];

test('we need to charge: sensible first choice at known places', () => {
  const ashore = bestChargers('out', { cars: pair(19, 28), km: 186.1, at: '2026-12-26T12:05:00+01:00' });
  assert.equal(ashore[0].station.id, ROUTES.out.stations.find((s) => s.name === 'Ionity Ringdalskogen').id);
  const hamar = bestChargers('out', { cars: pair(22, 30), km: 400, at: '2026-12-26T16:30:00+01:00' });
  assert.equal(hamar[0].station.clever, true);
});
test('we need to charge: waits for Norway when charging now would cost the ferry', () => {
  const l = bestChargers('out', { cars: pair(45, 52), km: 115, at: '2026-12-26T06:10:00+01:00' });
  assert.ok(l[0].afterFerry, l[0].station.name);
  assert.ok(l[0].spareMin >= 0);
});
test('we need to charge: blocked chargers never come up, levels add up, and it stays fast', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const id of ['out', 'home']) for (let i = 0; i < 60; i++) {
    const r = ROUTES[id], km = rnd() * r.km, a = 1 + rnd() * 99, b = 1 + rnd() * 99;
    const o = { cars: pair(a, b), km, at: +new Date(r.ferry.queueBy) - 6e4 * 120 + rnd() * 36e6 };
    const t0 = performance.now(), l = bestChargers(id, o), ctx = JSON.stringify({ id, ...o });
    assert.ok(performance.now() - t0 < 1500, 'slow ' + ctx);
    for (const x of l) {
      const past = km > r.ferry.km;
      if (past) assert.ok(x.station.km >= r.ferry.km, ctx);
      assert.ok(x.distanceKm >= -25.1, ctx);
      for (const [c, soc] of [['xc40', a], ['id4', b]]) {
        const v = x.cars[c];
        assert.ok(v.from <= soc + 0.01 && v.from >= 2.9 && v.to >= v.from - 0.11 && v.to <= 100, `${c} ${JSON.stringify(v)} ${ctx}`);
      }
      assert.ok(+x.at >= o.at - 1, ctx);
    }
    if (l[0]) assert.ok(!bestChargers(id, { ...o, blocked: [l[0].station.id] }).some((x) => x.station.id === l[0].station.id), ctx);
  }
});
test('we need to charge: nothing to suggest when full, empty or given rubbish', () => {
  assert.deepEqual(bestChargers('nope', { cars: pair(50, 50) }), []);
  assert.deepEqual(bestChargers('out', { cars: [] }), []);
  assert.deepEqual(bestChargers('out', { cars: pair(NaN, 50), km: 10 }), []);
  assert.ok(!bestChargers('out', { cars: pair(100, 100), km: 0, at: '2026-12-26T05:00:00+01:00' }).some((x) => x.cars.xc40.from >= 80));
});
