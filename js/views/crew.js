// Crew: ping the group to meet, see who is coming, and share where you are for a while.
import { status, enable, disable, isIOS, isIOSChrome } from '../notify.js';

const KINDS = {
  lunch: { name: 'Lunch', icon: 'utensils', wait: 30 },
  drinks: { name: 'Drinks', icon: 'beer', wait: 30 },
  lastrun: { name: 'Last run', icon: 'cable-car', wait: 10 },
  home: { name: 'Heading home', icon: 'house', wait: 0 },
  custom: { name: 'Other', icon: 'send', wait: 20 },
  charger: { name: 'Charger blocked', icon: 'plug-zap' }, // sent from the Drive section
};
const ANSWERS = {
  coming: { name: 'On my way', icon: 'check' },
  ten: { name: '10 minutes', icon: 'clock' },
  no: { name: 'Can\'t make it', icon: 'x' },
};
// Names and positions checked in OpenStreetMap on 21 December 2026.
const PLACES = [
  { name: 'Skihytta', lat: 61.30311, lng: 12.19493 },
  { name: 'Knettsetra', lat: 61.31637, lng: 12.21833 },
  { name: 'Fjellroa', lat: 61.31806, lng: 12.17417 },
  { name: 'Laaven', lat: 61.30913, lng: 12.23817 },
  { name: 'Trysil Turistsenter', lat: 61.30602, lng: 12.24194 },
  { name: 'Trysil Høyfjellssenter', lat: 61.32338, lng: 12.15408 },
];
const HOUR = 3600e3;
let core, el, icon, me;
let ui = {};
let form, map, focusId = null, picking = false, follow = null, geoProblem = '';

/* ---------- small helpers ---------- */
const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
const others = () => core.adults().filter((p) => p.name !== me);
const button = (cls, ic, text, onclick, attrs = {}) => el('button', { type: 'button', class: cls, onclick, ...attrs }, ic && icon(ic), text);
/** Rebuild a part of the page only when what it shows has changed, so nothing moves under a finger. */
function draw(node, key, build) {
  const k = JSON.stringify(key);
  if (node.dataset.key === k) return;
  node.dataset.key = k;
  node.replaceChildren(...[build()].flat(9).filter(Boolean));
}
const age = (d) => el('span', { 'data-ago': d }, core.fmt.ago(d));
const freshenAges = (root) => root.querySelectorAll('[data-ago]').forEach((n) => { n.textContent = core.fmt.ago(n.dataset.ago); });
async function busy(btn, job) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { return await job(); } catch (e) { core.oops(e); } finally { btn.disabled = false; }
}

/* ---------- where am I ---------- */
function position() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This browser cannot tell where you are.'));
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => ok({ lat: c.latitude, lng: c.longitude, accuracy: Math.round(c.accuracy) }),
      (e) => no(Object.assign(new Error(e.code === 1
        ? 'Location is blocked for this page. ' + (isIOS()
          ? `On iPhone, open Settings, Privacy & Security, Location Services, ${isIOSChrome() ? 'Chrome' : 'Safari Websites'}, and choose While Using the App. Then try again.`
          : 'Tap the icon to the left of the web address, open Permissions and allow Location. Then try again.')
        : e.code === 3 ? 'Finding you took too long. Try again under open sky.' : 'Your phone could not find where you are. Try again outside.'), { denied: e.code === 1 })),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
  });
}

/* ---------- sharing my spot ---------- */
const mySpot = () => core.state.locations.find((l) => l.person === me && new Date(l.expires_at) > Date.now());
const SHARE = 'crew.share'; // { person, until }: remembers the tap, so following survives a reload

async function sendSpot() {
  const run = follow;
  const spot = await position();
  if (!run || run !== follow) return;        // stopped while the phone was looking
  run.last = Date.now();
  run.saving = core.act('loc.share', spot);
  await run.saving;
}
function startFollowing(until) {
  clearInterval(follow?.timer);
  const run = follow = { until, last: 0, busy: false };
  run.tick = async () => {
    if (run !== follow || document.hidden || run.busy) return;
    if (Date.now() >= run.until) return stopSharing(true).catch(() => {});
    if (Date.now() - run.last < 60000) return;
    run.busy = true;
    try { await sendSpot(); geoProblem = ''; }
    catch (e) { run.last = Date.now(); if (e.denied) geoProblem = e.message; }
    finally { run.busy = false; drawSharing(); }
  };
  run.timer = setInterval(run.tick, 15000);
}
async function share(btn) {
  if (btn.disabled) return;
  btn.disabled = true; geoProblem = '';
  const label = btn.lastChild.textContent; btn.lastChild.textContent = 'Finding you…';
  try {
    if (!follow) startFollowing(Date.now() + 2 * HOUR);
    follow.busy = true;
    await sendSpot();
    if (!follow) return;
    follow.until = Date.now() + 2 * HOUR;
    core.local.set(SHARE, { person: me, until: follow.until });
    core.toast('Everyone in the group can see your spot now.');
  } catch (e) {
    if (!mySpot()) { clearInterval(follow?.timer); follow = null; }
    if (e instanceof core.ApiError) core.oops(e); else { geoProblem = e.message; core.toast(e.message, true); }
  } finally {
    if (follow) follow.busy = false;
    btn.disabled = false; btn.lastChild.textContent = label; refreshAll();
  }
}
async function stopSharing(quiet = false) {
  const run = follow;
  clearInterval(run?.timer); follow = null; core.local.del(SHARE);
  await run?.saving?.catch(() => {});        // an update on its way must not land after the stop
  await core.act('loc.stop');
  if (!quiet) core.toast('Your spot is gone from the map.');
}
function drawSharing() {
  if (!ui.sharing) return;
  const spot = mySpot();
  draw(ui.sharing, [!!spot, spot?.expires_at, geoProblem, core.online, !!follow], () => [
    spot ? [
      el('div', { class: 'crew-live' }, icon('locate-fixed'), el('div', { class: 'grow' },
        el('h3', {}, 'You are on the map'),
        el('p', {}, 'Updated ', age(spot.updated_at), `. Everyone in the group can see it. It disappears at ${core.fmt.time(spot.expires_at)}.`))),
      button('btn quiet wide', 'x', 'Stop sharing', (e) => busy(e.currentTarget, () => stopSharing())),
      follow
        ? el('p', { class: 'muted small' }, 'Your spot updates about once a minute while this page is open, for up to 2 hours.')
        : button('btn wide', 'refresh-cw', 'Update my spot', (e) => share(e.currentTarget)),
    ] : [
      button('btn wide', 'locate-fixed', 'Share where I am', (e) => share(e.currentTarget)),
      el('p', {}, 'Everyone in the group sees your spot. It disappears after 2 hours, or when you stop.'),
    ],
    geoProblem && el('p', { class: 'notice warn', role: 'alert' }, geoProblem),
    el('p', { class: 'muted small' }, 'A web page cannot follow a locked phone. Each spot is from the last time that person had this page open, so check how old it is.'),
  ]);
}
const spots = () => core.state.locations.filter((l) => new Date(l.expires_at) > Date.now());
function drawPeople() {
  const seen = spots().filter((l) => l.person !== me).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  draw(ui.people, seen, () => seen.length
    ? el('ul', { class: 'rows' }, seen.map((l) => el('li', {}, core.avatar(l.person, 36),
      el('div', { class: 'grow' }, el('h3', {}, l.person), el('p', { class: 'muted small' }, 'Seen ', age(l.updated_at), l.accuracy > 100 ? `, roughly (within ${Math.round(l.accuracy)} m)` : '')),
      window.L && button('btn quiet', 'map-pin', 'Find', () => showOnMap(l.lat, l.lng, l.person)))))
    : el('p', { class: 'empty' }, 'Nobody else is sharing their spot right now.'));
}

/* ---------- map ---------- */
function mapIcon(cls, size, child, anchorBottom = false) {
  return window.L.divIcon({ className: 'crew-pin ' + cls, html: child, iconSize: [size, size], iconAnchor: [size / 2, anchorBottom ? size : size / 2], popupAnchor: [0, anchorBottom ? -size : -size / 2] });
}
function buildMap(box) {
  const L = window.L;
  if (!L) { box.replaceWith(el('p', { class: 'empty' }, 'The map could not load. Open this page again when you have signal.')); return; }
  const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  // One finger scrolls the page, two fingers move the map.
  const m = L.map(box, { dragging: !touch, scrollWheelZoom: false, maxZoom: 17, minZoom: 10 });
  const home = [[61.299, 12.145], [61.337, 12.248]];
  m.setView([61.318, 12.196], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', { maxZoom: 18, attribution: 'Pistes &copy; <a href="https://www.opensnowmap.org">OpenSnowMap.org</a> (CC-BY-SA)' }).addTo(m);
  map = { m, touch, pins: new Map(), fitted: false };
  const choose = (p) => { setPlace({ ...p, from: 'pick' }); m.closePopup(); backToForm(); };
  for (const p of PLACES) {
    L.marker([p.lat, p.lng], { icon: mapIcon('spot', 28, el('span', {}, icon('utensils', 15))), title: p.name, alt: p.name, zIndexOffset: -500 })
      .bindPopup(() => el('div', { class: 'crew-pop' }, el('h3', {}, p.name), button('btn', 'bell-ring', 'Meet here', () => choose(p)))).addTo(m);
  }
  const c = core.TRIP.cabin;
  L.marker([c.lat, c.lng], { icon: mapIcon('cabin', 36, el('span', {}, icon('house', 20))), title: 'Our cabin', alt: 'Our cabin' })
    .bindPopup(() => el('div', { class: 'crew-pop' }, el('h3', {}, 'Our cabin'), button('btn', 'bell-ring', 'Meet here', () => choose({ name: 'Cabin', ...c })))).addTo(m);
  m.on('click', (e) => {
    if (!picking) return;
    const { lat, lng } = e.latlng.wrap();
    setPlace({ name: '', lat: +lat.toFixed(5), lng: +lng.toFixed(5), from: 'map' });
    backToForm();
  });
  // The section can be created or resized while hidden: measure again as soon as it has a size.
  new ResizeObserver(() => {
    if (!box.clientWidth) return;
    m.invalidateSize({ pan: false });
    if (!map.fitted) { map.fitted = true; m.fitBounds(home, { animate: false }); }
  }).observe(box);
}
function pin(id, lat, lng, key, make, popup, z = 0) {
  const { m, pins } = map, L = window.L;
  let p = pins.get(id);
  if (!p) {
    p = { mark: L.marker([lat, lng], { icon: make(), zIndexOffset: z }).addTo(m), key };
    p.mark.bindPopup(() => p.popup());
    pins.set(id, p);
  }
  p.mark.setLatLng([lat, lng]);
  if (p.key !== key) { p.key = key; p.mark.setIcon(make()); }
  p.popup = popup; p.live = true;
}
function drawMap() {
  if (!map) return;
  for (const p of map.pins.values()) p.live = false;
  for (const l of spots()) {
    const old = Date.now() - new Date(l.updated_at) > 30 * 60000;
    pin('person-' + l.person, l.lat, l.lng, String(old), () => mapIcon('person' + (old ? ' old' : ''), 42, core.avatar(l.person, 36)),
      () => el('div', { class: 'crew-pop' }, el('h3', {}, l.person === me ? 'You' : l.person), el('p', {}, 'Seen ' + core.fmt.ago(l.updated_at))), 500);
  }
  const meet = core.state.pings.filter((g) => g.lat != null && g.lng != null && g.kind !== 'charger' && (g.id === focusId || Date.now() - new Date(g.created_at) < 3 * HOUR));
  for (const g of meet) {
    pin('ping-' + g.id, g.lat, g.lng, String(g.id === focusId), () => mapIcon('meet' + (g.id === focusId ? ' focus' : ''), 44, el('span', {}, icon(KINDS[g.kind].icon, 22)), true),
      () => el('div', { class: 'crew-pop' }, el('h3', {}, headline(g)), el('p', {}, 'From ' + (g.sender === me ? 'you' : g.sender))), 800);
  }
  if (form.lat != null && form.kind) {
    pin('draft', form.lat, form.lng, 'draft', () => mapIcon('draft', 44, el('span', {}, icon('map-pin', 22)), true), () => el('div', { class: 'crew-pop' }, el('h3', {}, 'Your ping'), el('p', {}, 'Not sent yet')), 900);
  }
  for (const [id, p] of map.pins) if (!p.live) { p.mark.remove(); map.pins.delete(id); }
}
function showOnMap(lat, lng) {
  ui.mapBox.scrollIntoView({ block: 'center' });
  map?.m.setView([lat, lng], 15, { animate: false });
}
function setPicking(on) {
  picking = on;
  ui.pickBar.hidden = !on; ui.mapBox.classList.toggle('picking', on);
  ui.mapHint.hidden = on || !map?.touch;
  if (map?.touch) map.m.dragging[on ? 'enable' : 'disable']();
  if (on) { ui.pickBar.scrollIntoView({ block: 'start' }); }
}
function backToForm() { setPicking(false); (form.kind ? ui.details : ui.composer).scrollIntoView({ block: 'start' }); }

/* ---------- write a ping ---------- */
const blank = () => ({ kind: null, place: '', lat: null, lng: null, from: null, wait: 30, clock: '', targets: null });
const placeText = () => form.place.trim() || (form.from === 'gps' ? `${me}'s spot` : form.from === 'map' ? 'Spot on the map' : '');
function timeText() {
  if (form.wait !== 'clock') return core.fmt.time(Date.now() + form.wait * 60000);
  if (!form.clock) return '';
  if (form.clock >= core.fmt.time(Date.now())) return form.clock;
  return new Date(Date.now() + 24 * HOUR).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Europe/Oslo' }) + ' ' + form.clock; // already passed, so tomorrow
}
function headline(g) {
  const name = g.kind === 'custom' ? 'Meet up' : KINDS[g.kind]?.name || 'Ping';
  return [name, g.place && `${g.kind === 'home' ? 'to' : 'at'} ${g.place}`].filter(Boolean).join(' ');
}
function setPlace(p) {
  if (!form.kind) chooseKind('lunch');
  Object.assign(form, { place: p.name, lat: p.lat ?? null, lng: p.lng ?? null, from: p.from });
  ui.place.value = p.name;
  paint();
}
function chooseKind(kind) {
  form.kind = kind; form.wait = KINDS[kind].wait;
  ui.result.replaceChildren();
  if (!form.from || form.from === 'auto') {
    // Suggest the cabin when heading home, otherwise wherever you met last time.
    const p = kind === 'home' ? { name: 'Cabin', ...core.TRIP.cabin } : core.local.get('crew.place');
    Object.assign(form, { place: p?.name || '', lat: p?.lat ?? null, lng: p?.lng ?? null, from: p ? 'auto' : null });
    ui.place.value = form.place;
  }
  paint();
}
function paint() {
  const press = (n, on) => n.setAttribute('aria-pressed', on);
  ui.kinds.querySelectorAll('button').forEach((b) => press(b, b.dataset.kind === form.kind));
  ui.details.hidden = !form.kind;
  if (form.kind) {
    ui.places.querySelectorAll('[data-place]').forEach((b) => press(b, b.dataset.place === form.place));
    press(ui.gps, form.from === 'gps'); press(ui.pick, form.from === 'map');
    ui.gpsNote.hidden = form.from !== 'gps';
    ui.times.querySelectorAll('button').forEach((b) => press(b, b.dataset.wait === String(form.wait)));
    ui.clock.hidden = form.wait !== 'clock';
    const names = others();
    if (form.targets) form.targets = form.targets.filter((n) => names.some((p) => p.name === n));
    if (!form.targets?.length) form.targets = null;
    draw(ui.who, [names.map((p) => [p.name, p.color]), form.targets], () => [
      el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!form.targets), onclick: () => { form.targets = null; paint(); } }, icon('users'), 'Everyone'),
      names.map((p) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!form.targets?.includes(p.name)), onclick: () => {
        const now = form.targets || [];
        form.targets = now.includes(p.name) ? now.filter((n) => n !== p.name) : [...now, p.name];
        paint();
      } }, core.avatar(p.name, 26), p.name)),
    ]);
    const quiet = names.filter((p) => !p.push && (!form.targets || form.targets.includes(p.name))).map((p) => p.name);
    ui.quiet.hidden = !quiet.length;
    ui.quiet.textContent = `${list(quiet)} ${quiet.length > 1 ? 'have' : 'has'} notifications off and will only see this when opening the page.`;
    const at = timeText();
    ui.summary.textContent = `${headline({ kind: form.kind, place: placeText() })}${at ? ', ' + at : ''}`;
    ui.send.lastChild.textContent = form.targets ? `Send to ${list(form.targets)}` : 'Send to everyone';
  }
  drawMap();
}
async function send() {
  if (form.wait === 'clock' && !form.clock) { ui.clock.focus(); return core.toast('Choose a time first.', true); }
  if (form.kind === 'custom' && !ui.note.value.trim()) { ui.note.focus(); return core.toast('Write what it is about in the note.', true); }
  const place = placeText();
  const ping = { kind: form.kind, place, at_time: timeText(), note: ui.note.value.trim(), lat: form.lat, lng: form.lng };
  if (form.targets) ping.targets = form.targets;
  const label = ui.send.lastChild.textContent;
  ui.send.disabled = true; ui.send.lastChild.textContent = 'Sending…';
  try {
    const r = await core.push('ping', { ping });
    if (place && form.kind !== 'home' && !['gps', 'map'].includes(form.from)) core.local.set('crew.place', { name: place, lat: form.lat, lng: form.lng });
    const missed = r.ping.targets.filter((n) => !r.reached.includes(n));
    form = blank(); ui.place.value = ui.note.value = ui.clock.value = '';
    ui.result.replaceChildren(el('div', { class: 'card crew-result' },
      el('h3', {}, icon('check'), 'Ping sent'),
      r.reached.length > 0 && el('p', {}, `Notification sent to ${list(r.reached)}.`),
      missed.length > 0 && el('p', {}, `${r.reached.length ? '' : 'Nobody got a notification. '}${list(missed)} will only see it when opening this page.${r.reached.length ? '' : ' Call if it is urgent.'}`)));
    ui.composer.scrollIntoView({ block: 'start' });
  } catch (e) { core.oops(e); ui.send.lastChild.textContent = label; }
  finally { ui.send.disabled = false; refreshAll(); }
}
function buildComposer() {
  const placeChip = (p) => el('button', { type: 'button', class: 'chip', 'data-place': p.name, onclick: () => setPlace({ ...p, from: 'pick' }) }, p.name);
  ui.kinds = el('div', { class: 'crew-kinds' }, Object.entries(KINDS).filter(([k]) => k !== 'charger').map(([k, v]) =>
    el('button', { type: 'button', 'data-kind': k, onclick: () => chooseKind(k) }, icon(v.icon, 28), el('span', {}, v.name))));
  ui.place = el('input', { class: 'input', maxlength: '80', placeholder: 'Or type a place', 'aria-label': 'Place', oninput: () => {
    form.place = ui.place.value;
    if (!['gps', 'map'].includes(form.from)) { form.from = 'typed'; form.lat = form.lng = null; } // a typed name has no known position
    paint();
  } });
  ui.gps = button('chip', 'locate-fixed', 'Where I am now', async () => {
    const text = ui.gps.lastChild; ui.gps.disabled = true; text.textContent = 'Finding you…';
    try { const p = await position(); setPlace({ name: '', lat: p.lat, lng: p.lng, from: 'gps' }); }
    catch (e) { core.toast(e.message, true); }
    finally { ui.gps.disabled = false; text.textContent = 'Where I am now'; }
  });
  ui.pick = button('chip', 'map-pin', 'Pick on the map', () => map ? setPicking(true) : core.toast('The map could not load.', true));
  ui.places = el('div', { class: 'chips' }, PLACES.map(placeChip), placeChip({ name: 'Cabin', ...core.TRIP.cabin }), ui.gps, ui.pick);
  ui.gpsNote = el('p', { class: 'muted small' }, 'The people you ping will see this one spot on the map for a day. It does not follow you.');
  ui.clock = el('input', { class: 'input', type: 'time', 'aria-label': 'Clock time', oninput: () => { form.clock = ui.clock.value; paint(); } });
  ui.times = el('div', { class: 'crew-times' }, [[0, 'Now'], [10, '10 min'], [20, '20 min'], [30, '30 min'], ['clock', 'Clock']].map(([v, t]) =>
    el('button', { type: 'button', 'data-wait': String(v), onclick: () => { form.wait = v; paint(); if (v === 'clock') ui.clock.focus(); } }, t)));
  ui.who = el('div', { class: 'chips' });
  ui.note = el('input', { class: 'input', maxlength: '200', placeholder: 'Table by the window', 'aria-label': 'Note, optional' });
  ui.summary = el('p', { class: 'crew-summary', 'aria-live': 'polite' });
  ui.quiet = el('p', { class: 'muted small' });
  ui.send = button('btn signal wide crew-send', 'bell-ring', 'Send', send);
  ui.details = el('div', { class: 'crew-details', hidden: true },
    el('div', { class: 'crew-go' }, ui.summary, ui.send, ui.quiet),
    el('div', { class: 'block' }, el('h3', {}, 'Where'), ui.places, ui.gpsNote, ui.place),
    el('div', { class: 'block' }, el('h3', {}, 'When'), ui.times, ui.clock),
    el('div', { class: 'block' }, el('h3', {}, 'Who'), ui.who),
    el('div', { class: 'block' }, el('h3', {}, 'Note'), ui.note),
    button('btn quiet wide', null, 'Cancel', () => { form = blank(); ui.place.value = ui.note.value = ui.clock.value = ''; paint(); }));
  ui.result = el('div', { role: 'status' });
  return ui.composer = el('div', { class: 'block' }, el('h2', {}, 'Get everyone together'), ui.kinds, ui.result, ui.details);
}

/* ---------- pings and answers ---------- */
function pingCard(g) {
  const kind = KINDS[g.kind] || KINDS.custom, mine = g.sender === me, meet = g.kind !== 'charger';
  const answered = Object.fromEntries(g.replies.map((r) => [r.person, r.answer]));
  const groups = [...Object.entries(ANSWERS).map(([a, v]) => [v.name, g.targets.filter((n) => answered[n] === a), a]), ['No answer yet', g.targets.filter((n) => !answered[n]), 'none']];
  const focused = g.id === focusId;
  return el('article', { class: 'card crew-ping' + (focused ? ' focus' : ''), 'data-ping': g.id, tabindex: '-1' },
    el('div', { class: 'crew-ping-head' }, el('span', { class: 'crew-kind' }, icon(kind.icon, 26)),
      el('div', { class: 'grow' }, el('h3', {}, headline(g)), el('p', { class: 'muted small' }, mine ? 'You' : g.sender, ', ', age(g.created_at))),
      g.at_time && el('p', { class: 'crew-time num' }, g.at_time)),
    g.note && el('p', {}, g.note),
    meet && !mine && g.targets.includes(me) && el('div', { class: 'crew-answers', role: 'group', 'aria-label': 'Your answer' }, Object.entries(ANSWERS).map(([a, v]) =>
      el('button', { type: 'button', class: a, 'aria-pressed': String(answered[me] === a), onclick: (e) => {
        const box = e.currentTarget.parentNode, all = [...box.children];
        if (all.some((b) => b.disabled)) return;
        all.forEach((b) => { b.disabled = true; });
        core.push('reply', { ping_id: g.id, answer: a })
          .then((r) => core.toast(r.reached?.includes(g.sender) ? `${g.sender} got a notification with your answer.` : `Saved. ${g.sender} will see it when opening the page.`))
          .catch(core.oops).finally(() => all.forEach((b) => { b.disabled = false; }));
      } }, icon(v.icon), v.name))),
    meet && el('dl', { class: 'crew-groups' }, groups.filter(([, n]) => n.length).map(([name, who, a]) => el('div', { class: a },
      el('dt', {}, name), el('dd', {}, who.map((n) => el('span', {}, core.avatar(n, 26), n === me ? 'You' : n)))))),
    (g.lat != null || focused) && el('div', { class: 'crew-more' },
      g.lat != null && window.L && button('btn quiet', 'map', 'Show on map', () => showOnMap(g.lat, g.lng)),
      focused && !mySpot() && button('btn quiet', 'locate-fixed', 'Share where I am', (e) => share(e.currentTarget))),
    focused && !mySpot() && el('p', { class: 'muted small' }, 'Sharing shows your spot to everyone in the group. It disappears after 2 hours.'));
}
function drawPings() {
  const pings = core.state.pings.filter((g) => Date.now() - new Date(g.created_at) < 24 * HOUR);
  draw(ui.pings, [pings, focusId, !!mySpot()], () => pings.length ? pings.map(pingCard) : el('p', { class: 'empty' }, 'No pings in the last 24 hours. Choose what you are up for and send the first one.'));
}
async function focusPing(id) {
  focusId = id; drawPings(); drawMap();
  const find = () => ui.pings.querySelector(`[data-ping="${CSS.escape(id)}"]`);
  if (!find()) { // the phone may still show older saved data
    try { await core.refresh(); } catch { /* offline: handled below */ }
    if (focusId !== id) return;
    drawPings(); drawMap();
  }
  const card = find();
  if (!card) return core.toast(core.online ? 'That ping is more than 24 hours old, or was not for you.' : 'No connection, so that ping cannot load yet.', true);
  card.scrollIntoView({ block: 'center' }); card.focus({ preventScroll: true });
}

/* ---------- notifications ---------- */
const step = (n, title, text, art) => el('li', {}, el('div', { class: 'crew-art', 'aria-hidden': 'true' }, art), el('div', {}, el('h3', {}, `${n}. ${title}`), el('p', {}, text)));
const iphoneGuide = () => [
  el('h3', {}, 'Get pings on your iPhone'),
  el('p', {}, 'iPhone only allows notifications from pages on the Home Screen. It takes a minute, and needs iOS 16.4 or newer.'),
  el('ol', { class: 'crew-steps' },
    step(1, 'Tap Share', isIOSChrome() ? 'In Chrome it is the square with an arrow, at the right end of the address bar.' : 'It is the square with an arrow. If you don\'t see it, tap the three dots first.', el('span', { class: 'art-share' }, icon('share', 34))),
    step(2, 'Tap Add to Home Screen', 'Scroll down the list to find it, then tap Add.', el('span', { class: 'art-add' }, icon('plus', 26))),
    step(3, 'Open Trysil from the new icon', 'Enter the group code there again, go to Crew and turn on notifications.', el('img', { src: 'icons/icon-180.png', alt: '', width: 56, height: 56 }))),
];
function drawNotify() {
  const s = status();
  draw(ui.notify, [s, core.adults().map((p) => [p.name, !!p.push])], () => {
    const on = core.adults().filter((p) => p.push), off = core.adults().filter((p) => !p.push);
    const row = (ic, title, people) => people.length > 0 && el('li', {}, icon(ic), el('div', { class: 'grow' }, el('h3', {}, title), el('p', {}, list(people.map((p) => p.name === me ? 'you' : p.name)).replace(/^you/, 'You'))));
    const change = (fn) => async (e) => { await busy(e.currentTarget, () => fn(core)); refreshAll(); };
    return [
      el('div', { class: 'card block' }, {
        on: () => [el('div', { class: 'crew-live' }, icon('bell-ring'), el('h3', {}, 'Notifications are on for this phone')), button('btn quiet wide', 'bell-off', 'Turn off on this phone', change(disable))],
        off: () => [el('p', {}, 'Get a notification when someone pings you, even when your phone is locked.'), button('btn wide', 'bell-ring', 'Turn on notifications', change(enable)),
          !isIOS() && el('p', { class: 'muted small' }, 'On Android you can also open the Chrome menu and choose Add to Home screen, so the page opens like an app.')],
        blocked: () => [el('h3', {}, 'Notifications are blocked on this phone'), el('p', {}, isIOS()
          ? 'Open Settings, Notifications, Trysil and allow them. Then come back here.'
          : 'Tap the icon to the left of the web address, open Permissions and allow Notifications. Then load the page again.')],
        'needs-install': iphoneGuide,
        unsupported: () => [el('h3', {}, 'This browser cannot show notifications'), el('p', {}, isIOS() ? 'Update your iPhone to iOS 16.4 or newer and try again.' : 'On Android, open the page in Chrome. You can still see every ping here.')],
      }[s]()),
      el('ul', { class: 'rows' }, row('bell-ring', 'Get notifications', on), row('bell-off', 'Only see pings here', off)),
    ];
  });
}

function refreshAll() {
  if (!ui.pings || !core.state) return;
  me = core.state.me;
  paint(); drawPings(); drawSharing(); drawPeople(); drawNotify(); freshenAges(ui.root);
}

export default {
  mount(root, c) {
    core = c; ({ el, icon } = c); me = core.state.me; form = blank(); ui = { root };
    const mapEl = el('div', { class: 'crew-map', 'aria-label': 'Map of Trysilfjellet' });
    ui.pings = el('div', { class: 'block' }); ui.sharing = el('div', { class: 'card block' });
    ui.people = el('div'); ui.notify = el('div', { class: 'block' });
    ui.pickBar = el('div', { class: 'crew-pickbar', hidden: true, role: 'status' }, el('p', { class: 'grow' }, 'Tap the map where you want to meet.'), button('btn quiet', null, 'Cancel', backToForm));
    ui.mapBox = el('div', { class: 'crew-mapbox' }, mapEl);
    ui.mapHint = el('p', { class: 'muted small' }, 'Use two fingers to move the map.');
    root.append(el('h1', {}, 'Crew'),
      el('div', { class: 'crew-cols' },
        el('div', { class: 'crew-col' }, buildComposer(), el('div', { class: 'block' }, el('h2', {}, 'Pings'), ui.pings)),
        el('div', { class: 'crew-col' },
          el('div', { class: 'block' }, el('h2', {}, 'Who is where'), ui.pickBar, ui.mapBox, ui.mapHint, ui.sharing, ui.people),
          el('div', { class: 'block' }, el('h2', {}, 'Notifications'), ui.notify))));
    buildMap(mapEl);
    ui.mapHint.hidden = !map?.touch;
    const saved = core.local.get(SHARE);
    if (saved?.person === me && saved.until > Date.now() && mySpot()) { startFollowing(saved.until); follow.tick(); }
    else if (saved) core.local.del(SHARE);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { follow?.tick(); drawNotify(); } });
    // Tapping a second notification for a ping already in the address bar does not change the address.
    navigator.serviceWorker?.addEventListener('message', (e) => { const id = String(e.data?.go || '').match(/^#crew\/(.+)/)?.[1]; if (id && location.hash === e.data.go) focusPing(id); });
  },
  update() { refreshAll(); },
  show(param) {
    if (param) focusPing(param);
    else if (focusId) { focusId = null; drawPings(); drawMap(); }
    drawNotify();
  },
  hide() { setPicking(false); },
};
