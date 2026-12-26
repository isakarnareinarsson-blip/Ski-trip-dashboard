import { LOOKS, currentLook, setLook } from '../look.js';
// Cabin: the house and its codes, cooking and cleaning, shared lists and a private packing list.
let core, el, icon, root;
let sub = 'house';
const box = {};               // the parts of the page that get redrawn
const live = {};              // the two shared lists
const drafts = new Map();     // text from a sheet that was closed before saving
const SUBS = [['house', 'House', 'house'], ['lists', 'Lists', 'list-checks'], ['packing', 'Packing', 'luggage']];
const ALIAS = { roster: 'house', duties: 'house', codes: 'house', bring: 'lists', outof: 'lists' };
const HERO = ['address', 'keybox', 'wifi_name', 'wifi_pass', 'checkin', 'checkout'];
const UNDO_MS = 6000;

/* ---------- small helpers ---------- */
/** Redraw only when the data behind it changed, and keep keyboard focus where it was. */
function paint(node, data, build) {
  const sig = JSON.stringify(data);
  if (node.sig === sig) return;
  node.sig = sig;
  const f = node.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  node.replaceChildren(...[build()].flat(9).filter(Boolean));
  if (f) node.querySelector(`[data-f="${CSS.escape(f)}"]`)?.focus({ preventScroll: true });
}
const me = () => core.state.me;
const text = (v) => String(v ?? '').trim();
const cabin = (key) => core.state.cabin?.find((c) => c.key === key);
const value = (key) => text(cabin(key)?.value);
const label = (key, fallback) => cabin(key)?.label || fallback;
const words = (s) => text(s).split(/[^\p{L}]+/u).filter(Boolean);
const includesMe = (s) => { const w = words(s); return w.includes(me()) || w.some((x) => x.toLowerCase() === 'everyone'); };
const httpsUrl = (v) => { try { const u = new URL(v); return u.protocol === 'https:' ? u : null; } catch { return null; } };
const join = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

async function copy(what, v) {
  try { await navigator.clipboard.writeText(v); core.toast(what + ' copied.'); }
  catch { core.toast('Copying is blocked here. Press and hold the text instead.', true); }
}

/* ---------- edit sheet: never overwrites what someone else just wrote ---------- */
function edit({ key, title, fields, read, save, hint }) {
  const kept = drafts.get(key); drafts.delete(key);
  let base = kept?.base || read(), saved = false;
  const inputs = {}, clash = {};
  const form = el('form', { class: 'cabin-form' });
  if (hint) form.append(el('p', { class: 'muted' }, hint));
  if (kept) {
    const again = el('div', { class: 'notice cabin-clash' }, el('p', { class: 'grow' }, 'Your unsaved text is still here.'),
      el('button', { type: 'button', class: 'btn quiet', onclick: () => { base = read(); for (const f of fields) { inputs[f.name].value = base[f.name]; clash[f.name].replaceChildren(); inputs[f.name].dispatchEvent(new Event('input')); } again.remove(); } }, 'Start over'));
    form.append(again);
  }
  for (const f of fields) {
    const input = el(f.area ? 'textarea' : 'input', { class: 'input', id: 'cabin-f-' + f.name, name: f.name, autocomplete: 'off', maxlength: String(f.max), rows: f.area ? '5' : null, autocapitalize: f.exact ? 'none' : null, spellcheck: f.exact ? 'false' : null });
    input.value = kept ? kept.values[f.name] : base[f.name];
    inputs[f.name] = input; clash[f.name] = el('div', { role: 'alert' });
    form.append(el('div', { class: 'cabin-field' }, el('label', { for: input.id }, f.label), input, f.extra?.(input), clash[f.name]));
  }
  const btn = el('button', { class: 'btn wide', type: 'submit' }, 'Save');
  form.append(btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // The database cuts off longer text, and the quick choices can go past the limit of the text box.
    const long = fields.find((f) => inputs[f.name].value.trim().length > f.max);
    if (long) { inputs[long.name].focus(); return core.toast(`${long.label} is too long. Keep it under ${long.max} characters.`, true); }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await core.refresh().catch(() => {});     // compare with the newest version first
      const latest = read(), out = {}; let stop = false;
      for (const { name } of fields) {
        const mine = inputs[name].value.trim(), theirs = latest[name];
        clash[name].replaceChildren();
        if (mine === base[name]) { out[name] = theirs; if (theirs !== base[name]) { inputs[name].value = theirs; inputs[name].dispatchEvent(new Event('input')); } }
        else { out[name] = mine; if (theirs !== base[name] && theirs !== mine) { stop = true; clash[name].append(clashNote(inputs[name], theirs, mine, clash[name])); } }
      }
      const before = latest; base = latest;
      if (stop) return;
      await save(out, before);
      saved = true; core.toast('Saved.'); form.closest('dialog')?.close();
    } catch (err) { core.oops(err); }
    finally { btn.disabled = false; btn.textContent = 'Save'; }
  });
  core.sheet(title, form);
  form.closest('dialog').addEventListener('close', () => {
    const values = Object.fromEntries(fields.map((f) => [f.name, inputs[f.name].value]));
    if (!saved && fields.some((f) => values[f.name].trim() !== base[f.name])) { drafts.set(key, { base, values }); core.toast('Not saved. Open it again to finish.'); }
  });
}
function clashNote(input, theirs, mine, holder) {
  const use = (v) => { input.value = v; input.dispatchEvent(new Event('input')); holder.replaceChildren(); input.focus(); };
  return el('div', { class: 'notice warn cabin-clash' },
    el('p', {}, 'Someone changed this while you were typing. It now says: ', el('b', {}, theirs || '(empty)')),
    el('p', {}, 'Save again to replace it with yours, or:'),
    el('div', { class: 'chips' },
      el('button', { type: 'button', class: 'chip', onclick: () => use(theirs) }, 'Keep theirs'),
      theirs && mine && el('button', { type: 'button', class: 'chip', onclick: () => use(theirs + (input.tagName === 'TEXTAREA' ? '\n' : ', ') + mine) }, 'Keep both')));
}
function editCabin(keys, title, hint) {
  edit({
    key: 'cabin.' + keys.join(), title, hint,
    fields: keys.map((k) => ({ name: k, label: label(k, k), area: k === 'notes' || k === 'parking' || k === 'host', max: 1000, exact: ['keybox', 'wifi_name', 'wifi_pass', 'booking'].includes(k) })),
    read: () => Object.fromEntries(keys.map((k) => [k, value(k)])),
    save: async (out, before) => { for (const k of keys) if (out[k] !== before[k]) await core.act('cabin.set', { key: k, value: out[k] }); },
  });
}
const pencil = (name, onclick) => el('button', { class: 'icon-btn', 'aria-label': 'Edit ' + name, 'data-f': 'edit-' + name, onclick }, icon('pencil'));

/* ---------- the house ---------- */
function drawCodes() {
  const hidden = core.local.get('cabin.hide', false);
  paint(box.codes, [core.state.cabin, hidden], () => {
    const address = value('address'), key = value('keybox'), net = value('wifi_name'), pass = value('wifi_pass');
    const secret = (v, cls) => el('p', { class: 'cabin-secret ' + cls, 'aria-label': hidden ? 'Hidden' : null }, hidden ? '••••••' : v);
    const copyBtn = (what, v) => el('button', { class: 'btn quiet', 'data-f': 'copy-' + what, 'aria-label': 'Copy ' + what.toLowerCase(), onclick: () => copy(what, v) }, icon('copy'), 'Copy');
    const editKey = () => editCabin(['keybox'], 'Key box code');
    const editWifi = () => editCabin(['wifi_name', 'wifi_pass'], 'Wi-Fi');
    return [
      el('div', { class: 'cabin-address' },
        el('div', { class: 'cabin-address-top' }, icon('map-pin', 24), el('p', { class: 'grow' }, address || 'No address yet.'), pencil('address', () => editCabin(['address'], 'Address'))),
        address && el('div', { class: 'inline' },
          el('a', { class: 'btn cabin-go', target: '_blank', rel: 'noopener noreferrer', href: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(address) }, icon('navigation'), 'Navigate'),
          el('button', { class: 'btn cabin-ghost', 'data-f': 'copy-address', onclick: () => copy('Address', address) }, icon('copy'), 'Copy'))),
      el('div', { class: 'cabin-codes' },
        el('div', { class: 'cabin-code' },
          el('div', { class: 'cabin-code-head' }, icon('key-round'), el('h2', { class: 'grow' }, 'Key box'), key && pencil('key box code', editKey)),
          key ? [secret(key, 'big'), copyBtn('Key box code', key)]
            : [el('p', { class: 'muted' }, 'The host has not sent the code yet. Whoever gets it first, add it here for everyone.'),
              el('button', { class: 'btn', 'data-f': 'add-key', onclick: editKey }, icon('plus'), 'Add the code')]),
        el('div', { class: 'cabin-code' },
          el('div', { class: 'cabin-code-head' }, icon('wifi'), el('h2', { class: 'grow' }, 'Wi-Fi'), (net || pass) && pencil('Wi-Fi', editWifi)),
          net && el('p', { class: 'cabin-net' }, 'Network ', el('b', {}, net)),
          pass ? [secret(pass, ''), copyBtn('Wi-Fi password', pass)]
            : [el('p', { class: 'muted' }, net ? 'No password here yet. ' : '', 'Airbnb shows the Wi-Fi 48 hours before check-in, so look there from Thursday 24 December.'),
              el('button', { class: 'btn', 'data-f': 'add-wifi', onclick: editWifi }, icon('plus'), net ? 'Add the password' : 'Add the Wi-Fi')])),
      (key || pass) && el('button', { class: 'cabin-textbtn', 'data-f': 'hide', 'aria-pressed': String(hidden), onclick: () => { core.local.set('cabin.hide', !hidden); drawCodes(); } }, hidden ? 'Show codes' : 'Hide codes'),
    ];
  });
}
function drawDetails() {
  paint(box.details, core.state.cabin, () => {
    const time = (k, name) => el('div', { class: 'cabin-time' }, el('div', { class: 'grow' }, el('h3', {}, name), el('p', { class: value(k) ? '' : 'muted' }, value(k) || 'Not added yet.')), pencil(name.toLowerCase(), () => editCabin([k], name)));
    const rest = (core.state.cabin || []).filter((c) => !HERO.includes(c.key));
    return [
      el('h2', {}, 'Good to know'),
      el('div', { class: 'cabin-times' }, time('checkin', 'Check-in'), time('checkout', 'Check-out')),
      el('ul', { class: 'cabin-facts' }, rest.map((c) => {
        const v = text(c.value), url = httpsUrl(v);
        return el('li', {}, el('div', { class: 'grow' }, el('h3', {}, c.label),
          url ? el('a', { class: 'cabin-link', href: url.href, target: '_blank', rel: 'noopener noreferrer' }, 'Open on ' + url.hostname.replace(/^www\./, ''), icon('external-link', 18))
            : el('p', { class: 'cabin-pre' + (v ? '' : ' muted') }, v || (c.key === 'notes' ? 'Nothing yet. Add things like heating, bins and how the sauna works.' : 'Not added yet.'))),
        pencil(c.label.toLowerCase(), () => editCabin([c.key], c.label)));
      })),
    ];
  });
}

/* ---------- cooking and cleaning ---------- */
function drawRoster() {
  const days = [...(core.state.duties || [])].sort((a, b) => a.day.localeCompare(b.day)), today = core.fmt.iso();
  paint(box.roster, [days, today, me()], () => {
    const mine = (k) => days.filter((d) => d.day >= today && includesMe(d[k])).map((d) => core.fmt.day(d.day).split(' ').slice(0, 2).join(' ').replace(',', ''));
    const cook = mine('cooks'), clean = mine('cleaners');
    const line = (name, who) => el('p', { class: 'cabin-duty' + (includesMe(who) ? ' mine' : '') }, el('span', { class: 'cabin-duty-name' }, name), el('span', { class: 'cabin-duty-who' }, text(who).replace(/ & /g, '\u00a0&\u00a0') || 'Nobody yet'));
    return [
      el('h2', {}, 'Cooking and cleaning'),
      days.length ? el('p', { class: 'cabin-mine' },
        cook.length || clean.length ? ['You ', cook.length ? ['cook ', el('b', {}, join(cook))] : null, cook.length && clean.length ? ', and ' : null, clean.length ? ['clean ', el('b', {}, join(clean))] : null, '.'] : 'You have nothing left to do.')
        : el('p', { class: 'empty' }, 'The plan is not here yet.'),
      el('ol', { class: 'cabin-run' }, days.map((d) => {
        const [wd, num] = core.fmt.day(d.day).replace(',', '').split(' ');
        return el('li', { class: d.day === today ? 'today' : d.day < today ? 'past' : '', 'aria-current': d.day === today ? 'date' : null },
          el('div', { class: 'cabin-date' }, el('span', {}, d.day === today ? 'Today' : wd), el('b', { class: 'num' }, num)),
          el('div', { class: 'grow cabin-day' }, line('Cook', d.cooks), line('Clean', d.cleaners), text(d.note) && el('p', { class: 'cabin-note' }, d.note)),
          pencil('the plan for ' + core.fmt.day(d.day), () => editDuty(d.day)));
      })),
    ];
  });
}
/** Couples and names already used in the plan, plus anyone missing, as quick choices. */
function crews() {
  const adults = core.adults().map((p) => p.name), seen = new Set();
  for (const d of core.state.duties || []) for (const t of (text(d.cooks) + ',' + text(d.cleaners)).split(',').map(text)) if (t.includes('&') && t.split('&').every((n) => adults.includes(n.trim()))) seen.add(t);
  const inPair = new Set([...seen].flatMap(words));
  return [...seen, ...adults.filter((n) => !inPair.has(n)), 'Everyone'];
}
function editDuty(day) {
  const parts = (v) => v.split(',').map(text).filter(Boolean);
  const chips = (input) => {
    const wrap = el('div', { class: 'chips' }), options = crews();
    const draw = () => { for (const b of wrap.children) b.setAttribute('aria-pressed', String(parts(input.value).includes(b.dataset.who))); };
    wrap.append(...options.map((who) => el('button', { type: 'button', class: 'chip', 'data-who': who, onclick: () => {
      const now = parts(input.value);
      input.value = (now.includes(who) ? now.filter((x) => x !== who) : who === 'Everyone' ? [who] : [...now.filter((x) => x !== 'Everyone'), who]).join(', ');
      draw();
    } }, who)));
    input.addEventListener('input', draw); setTimeout(draw);
    return wrap;
  };
  edit({
    key: 'duty.' + day, title: core.fmt.day(day),
    fields: [{ name: 'cooks', label: 'Who cooks', max: 120, extra: chips }, { name: 'cleaners', label: 'Who cleans', max: 120, extra: chips }, { name: 'note', label: 'Note', max: 200 }],
    read: () => { const d = core.state.duties.find((x) => x.day === day) || {}; return { cooks: text(d.cooks), cleaners: text(d.cleaners), note: text(d.note) }; },
    save: (out) => core.act('duty.set', { day, ...out }),
  });
}

/* ---------- shared lists ---------- */
/** Shows changes at once and takes them back if saving fails. */
function shared(name, draw) {
  const ticks = new Map(), queue = new Map(), leaving = new Map(), gone = new Set();
  let adding = [], order = null, orderQueue = Promise.resolve();
  // Ids missing from the new order (just added, or bought) keep their place at the end.
  const place = (x) => { const i = order.ids.indexOf(x.id); return i < 0 ? Infinity : i; };
  const sorted = (rows) => !order ? rows : rows.map((x) => [place(x), x]).sort((a, b) => a[0] === b[0] ? 0 : a[0] - b[0]).map((r) => r[1]);
  const send = (id) => {
    const l = leaving.get(id); if (!l) return;
    clearTimeout(l); leaving.delete(id); gone.add(id); draw();
    core.act(name + '.del', { id }).catch((e) => { gone.delete(id); core.oops(e); draw(); });
  };
  return {
    rows: () => [
      ...sorted((core.state[name] || []).filter((x) => !gone.has(x.id))).map((x) => ({ ...x, done: ticks.get(x.id)?.done ?? x.done, leaving: leaving.has(x.id) })),
      ...adding.map((a) => ({ ...a.item, id: a.key, waiting: true })),
    ],
    tick(id, done) {
      const t = { done, saved: false }; ticks.set(id, t); draw();
      queue.set(id, (queue.get(id) || Promise.resolve()).then(async () => {
        if (ticks.get(id) !== t) return;       // tapped again before this one was sent
        try { await core.act(name + '.toggle', { id, done }); t.saved = true; if (core.online && ticks.get(id) === t) ticks.delete(id); }
        catch (e) { if (ticks.get(id) === t) ticks.delete(id); core.oops(e); }
        draw();
      }));
    },
    reorder(ids) {
      const o = { ids, saved: false }; order = o; draw();
      orderQueue = orderQueue.then(async () => {
        if (order !== o) return;               // moved again before this one was sent
        try { await core.act(name + '.order', { ids }); o.saved = true; if (core.online && order === o) order = null; }
        catch (e) { if (order === o) order = null; core.oops(e); }
        draw();
      });
    },
    async add(item) {
      const a = { key: 'new' + Math.random(), item, saved: false }; adding.push(a); draw();
      try { await core.act(name + '.add', name === 'bring' ? { item: item.item, person: item.person } : { item: item.item }); a.saved = true; if (core.online) adding = adding.filter((x) => x !== a); return true; }
      catch (e) { adding = adding.filter((x) => x !== a); core.oops(e); return false; }
      finally { draw(); }
    },
    remove(id) { leaving.set(id, setTimeout(() => send(id), UNDO_MS)); draw(); },
    undo(id) { clearTimeout(leaving.get(id)); leaving.delete(id); draw(); },
    flush() { [...leaving.keys()].forEach(send); },
    settle() { if (!core.online) return; for (const [id, t] of ticks) if (t.saved) ticks.delete(id); if (order?.saved) order = null; adding = adding.filter((a) => !a.saved); },
  };
}
/** The handle that moves an item up or down: drag it, or use the arrow keys. */
let dragging = false;
function handle(x, list) {
  const movable = (li) => li?.dataset.move ? li : null;
  const ids = (ul) => [...ul.children].filter(movable).map((li) => Number(li.dataset.move));
  const btn = el('button', { class: 'icon-btn cabin-grip', 'aria-label': 'Move ' + x.item + '. Drag, or use the up and down arrow keys', 'data-f': 'move-' + x.id }, icon('grip'));
  btn.addEventListener('keydown', (e) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!step) return;
    e.preventDefault();
    const all = ids(btn.closest('ul')), i = all.indexOf(x.id), j = i + step;
    if (j < 0 || j >= all.length) return;
    [all[i], all[j]] = [all[j], all[i]]; list.reorder(all);
  });
  btn.addEventListener('pointerdown', (e) => {
    if (e.button || dragging) return;
    const li = btn.closest('li'), ul = li.parentElement, before = ids(ul).join();
    dragging = true; li.classList.add('cabin-moving'); btn.setPointerCapture(e.pointerId);
    // The neighbours move, never the held row: taking it out of the page would end the touch.
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (ev.clientY < 90) scrollBy(0, -12); else if (ev.clientY > innerHeight - 130) scrollBy(0, 12);
      for (let up; (up = movable(li.previousElementSibling)) && ev.clientY < up.getBoundingClientRect().top + up.offsetHeight / 2;) li.after(up);
      for (let down; (down = movable(li.nextElementSibling)) && ev.clientY > down.getBoundingClientRect().top + down.offsetHeight / 2;) li.before(down);
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      btn.removeEventListener('pointermove', move);
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.removeEventListener(t, end);
      dragging = false; li.classList.remove('cabin-moving');
      const after = ids(ul);
      box.outof.sig = null;                    // the rows were moved by hand, so draw them again
      if (ev.type === 'pointerup' && after.join() !== before) list.reorder(after); else drawOutof();
    };
    btn.addEventListener('pointermove', move);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(t, end);
  });
  return btn;
}
function row(x, list, extra) {
  if (x.leaving) return el('li', {}, el('span', { class: 'grow muted' }, 'Deleted ' + x.item), el('button', { class: 'btn quiet', 'data-f': 'del-' + x.id, onclick: () => list.undo(x.id) }, 'Undo'));
  return el('li', { class: x.waiting ? 'cabin-waiting' : '' },
    el('label', { class: 'cabin-tick grow' },
      el('input', { type: 'checkbox', class: 'check', checked: !!x.done, disabled: !!x.waiting, 'data-f': 'tick-' + x.id, onchange: (e) => list.tick(x.id, e.target.checked) }),
      el('span', { class: 'grow' }, el('span', { class: x.done ? 'done' : '' }, x.item), extra && el('span', { class: 'cabin-by small muted' }, x.waiting ? 'Saving…' : extra))),
    !x.waiting && el('button', { class: 'icon-btn', 'aria-label': 'Delete ' + x.item, 'data-f': 'del-' + x.id, onclick: () => list.remove(x.id) }, icon('trash-2')));
}
function drawBring() {
  const mineOnly = core.local.get('cabin.mine', false), all = live.bring.rows(), mine = all.filter((x) => x.person === me());
  for (const b of box.filter.children) b.setAttribute('aria-pressed', String((b.dataset.v === 'mine') === mineOnly));
  const shown = mineOnly ? mine : all, left = shown.filter((x) => !x.done && !x.leaving).length;
  box.bringLeft.textContent = shown.length ? (left ? left + ' to go' : 'All ready') : '';
  paint(box.bring, [shown, mineOnly], () => shown.length
    ? el('ul', { class: 'rows' }, shown.map((x) => { const li = row(x, live.bring, x.person === me() ? 'You bring it' : x.person + ' brings it'); if (!x.leaving) li.prepend(core.avatar(x.person || '?', 32)); return li; }))
    : el('p', { class: 'empty' }, mineOnly ? 'Nothing on your name yet.' : 'Nothing here yet. Add board games, a speaker or spices.'));
}
function drawOutof() {
  if (dragging) return;                        // never redraw under someone's finger
  const rows = live.outof.rows(), left = rows.filter((x) => !x.done && !x.leaving).length;
  box.outofLeft.textContent = rows.length ? (left ? left + ' to buy' : 'All bought') : '';
  paint(box.outof, rows, () => rows.length ? el('ul', { class: 'rows' }, rows.map((x) => {
    const li = row(x, live.outof, x.added_by ? 'Added by ' + (x.added_by === me() ? 'you' : x.added_by) : null);
    if (left > 1 && !x.done && !x.leaving && !x.waiting) { li.dataset.move = x.id; li.prepend(handle(x, live.outof)); }
    return li;
  }))
    : el('p', { class: 'empty' }, 'Nothing is missing. Add things here when they run out.'));
}
/** One-line add form. Typed text comes back if saving fails. */
function addForm(name, placeholder, onadd, extra) {
  const input = el('input', { class: 'input', 'aria-label': name, placeholder, maxlength: '120', autocomplete: 'off', enterkeyhint: 'done' });
  return el('form', { class: 'cabin-add', onsubmit: async (e) => {
    e.preventDefault(); const v = input.value.trim(); if (!v) return input.focus();
    input.value = ''; input.focus();
    if (await onadd(v) === false) input.value = input.value.trim() ? v + ', ' + input.value : v;
  } }, el('div', { class: 'inline' }, input, el('button', { class: 'btn', type: 'submit' }, 'Add')), extra);
}

/* ---------- my packing list (only on this phone) ---------- */
const PACK = [
  ['On the mountain', [['jacket', 'Ski jacket', 'ski'], ['trousers', 'Ski trousers', 'ski'], ['base', 'Base layers'], ['fleece', 'Mid-layer fleece'], ['socks', 'Ski socks', 'ski'], ['gloves', 'Gloves or mittens'], ['beanie', 'Beanie'], ['neck', 'Neck gaiter'], ['goggles', 'Goggles', 'ski'], ['sunglasses', 'Sunglasses'], ['helmet', 'Helmet', 'ski'], ['skipass', 'SkiPass', 'ski'], ['sunscreen', 'Sunscreen and lip balm']]],
  ['Papers and money', [['passport', 'Passport'], ['ehic', 'Blue EU health card'], ['insurance', 'Travel insurance details'], ['bank', 'Bank card']]],
  ['Bag', [['phone', 'Phone and charger'], ['power', 'Power bank'], ['toiletries', 'Toiletries'], ['shoes', 'After-ski shoes'], ['swim', 'Swimwear'], ['meds', 'Painkillers and plasters'], ['bottle', 'Water bottle']]],
];
const PACK_CHILD = [
  ['Clothes', [['c-suit', 'Snowsuit'], ['c-warm', 'Warm layers'], ['c-mitts', 'Mittens and booties']]],
  ['Every day', [['c-nappies', 'Nappies and wipes'], ['c-food', 'Food and snacks'], ['c-bottle', 'Bottle'], ['c-sun', 'Sunscreen for children'], ['c-meds', 'Medicine and thermometer']]],
  ['Sleep and travel', [['c-bag', 'Sleeping bag'], ['c-cot', 'Travel cot, if needed'], ['c-seat', 'Child car seat'], ['c-sled', 'Sled or carrier']]],
];
const NO_SKI = ['Mie'], PARENTS = ['Mads', 'Benedicte'];
// Item names on the old page, so ticks made there are kept.
const OLD = { 'Ski jacket': 'jacket', 'Ski trousers': 'trousers', 'Base layers (x2)': 'base', 'Mid-layer fleece': 'fleece', 'Ski socks': 'socks', 'Gloves / mittens': 'gloves', 'Beanie': 'beanie', 'Neck gaiter / buff': 'neck', 'Goggles': 'goggles', 'Sunglasses': 'sunglasses', 'Helmet': 'helmet', 'Sunscreen + lip balm': 'sunscreen', 'Passport': 'passport', 'Health insurance card (EHIC)': 'ehic', 'Travel insurance details': 'insurance', 'Bank card + some NOK': 'bank', 'Phone + charger': 'phone', 'Power bank': 'power', 'Toiletries': 'toiletries', 'After-ski shoes': 'shoes', 'Swimwear (sauna)': 'swim', 'Painkillers / plasters': 'meds', 'Reusable water bottle': 'bottle' };
let bag = 'mine', lastGone = null;
const packKey = () => 'packing.' + me();
const pack = () => ({ done: {}, added: [], removed: [], ...core.local.get(packKey(), {}) });
function savePack(change) { const p = pack(); change(p); core.local.set(packKey(), p); drawPacking(); }
function carryOver() {
  if (core.local.get('packing.moved')) return;
  let old; try { old = JSON.parse(localStorage.getItem('trysil-packing')); } catch { /* unreadable */ }
  if (!old || typeof old !== 'object') return;
  const p = pack();
  for (const [name, id] of Object.entries(OLD)) if (old[name] === true) p.done[id] = true;
  core.local.set(packKey(), p); core.local.set('packing.moved', true);
}
function drawPacking() {
  const parent = PARENTS.includes(me()); if (!parent) bag = 'mine';
  const p = pack(), child = core.state.people.find((x) => x.kind === 'child')?.name || 'Child';
  paint(box.packing, [p, bag, lastGone, me()], () => {
    const groups = (bag === 'child' ? PACK_CHILD : PACK).map(([name, items]) => [name === 'On the mountain' && NO_SKI.includes(me()) ? 'Outdoors' : name, items.filter((i) => !(i[2] === 'ski' && NO_SKI.includes(me())))]);
    const own = p.added.filter((a) => a.bag === bag); if (own.length) groups.push(['Added by you', own.map((a) => [a.id, a.name])]);
    const has = ([id]) => !p.removed.includes(id), items = groups.flatMap((g) => g[1]).filter(has), done = items.filter(([id]) => p.done[id]).length;
    const line = ([id, name]) => {
      if (id === lastGone) return el('li', {}, el('span', { class: 'grow muted' }, 'Removed ' + name), el('button', { class: 'btn quiet', 'data-f': 'pdel-' + id, onclick: () => { lastGone = null; savePack((x) => { x.removed = x.removed.filter((r) => r !== id); }); } }, 'Undo'));
      return el('li', {}, el('label', { class: 'cabin-tick grow' },
        el('input', { type: 'checkbox', class: 'check', checked: !!p.done[id], 'data-f': 'pack-' + id, onchange: (e) => { const on = e.target.checked; savePack((x) => { if (on) x.done[id] = true; else delete x.done[id]; }); } }),
        el('span', { class: 'grow' + (p.done[id] ? ' done' : '') }, name)),
      el('button', { class: 'icon-btn', 'aria-label': 'Remove ' + name, 'data-f': 'pdel-' + id, onclick: () => { lastGone = id; savePack((x) => { x.removed.push(id); }); } }, icon('x')));
    };
    const missing = (bag === 'child' ? PACK_CHILD : PACK).flatMap((g) => g[1]).filter(([id]) => p.removed.includes(id) && id !== lastGone);
    return [
      parent && el('div', { class: 'seg' }, [['mine', 'Me'], ['child', child]].map(([v, t]) => el('button', { 'aria-pressed': String(bag === v), 'data-f': 'bag-' + v, onclick: () => { bag = v; lastGone = null; drawPacking(); } }, t))),
      el('div', { class: 'cabin-progress' }, el('p', {}, el('b', { class: 'num' }, done + ' of ' + items.length), ' packed'), el('progress', { max: String(items.length || 1), value: String(done), 'aria-label': 'Packed' })),
      bag === 'child' && el('p', { class: 'muted' }, `The other parent has a separate list on their phone, so agree who packs what for ${child}.`),
      el('div', { class: 'cabin-bags' }, groups.map(([name, list]) => { const show = list.filter((i) => has(i) || i[0] === lastGone); return show.length ? el('section', { class: 'cabin-bag' }, el('h3', {}, name), el('ul', {}, show.map(line))) : null; })),
      missing.length > 0 && el('button', { class: 'cabin-textbtn', 'data-f': 'restore', onclick: () => savePack((x) => { const ids = missing.map((i) => i[0]); x.removed = x.removed.filter((r) => !ids.includes(r)); }) }, `Bring back ${missing.length} removed`),
    ];
  });
}

/* ---------- the look of the page ---------- */
function lookSwitch() {
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Look' });
  const paint = () => seg.replaceChildren(...Object.entries(LOOKS).map(([id, name]) => el('button', {
    'aria-pressed': String(id === currentLook()), onclick: () => { setLook(id); paint(); },
  }, name)));
  paint();
  return el('section', { class: 'block' }, el('h2', {}, 'Look'), el('p', { class: 'muted' }, 'Only changes this phone.'), seg);
}

/* ---------- signing out ---------- */
function signOut() {
  const btn = el('button', { class: 'btn signal wide', onclick: async () => {
    btn.disabled = true;
    try { await core.act('logout'); } catch (e) { btn.disabled = false; return core.oops(e); }
    core.local.del('token'); core.local.del('state'); location.reload();
  } }, 'Sign out');
  core.sheet('Sign out?', el('p', {}, 'You need the group code to get back in. Your packing list stays on this phone.'), btn);
}

/* ---------- page ---------- */
function open(name) {
  sub = name;
  for (const [id] of SUBS) box['page-' + id].hidden = id !== name;
  for (const b of box.nav.children) b.setAttribute('aria-pressed', String(b.dataset.id === name));
}
const redraw = () => { drawCodes(); drawRoster(); drawDetails(); drawBring(); drawOutof(); drawPacking(); };

export default {
  mount(r, c) {
    root = r; core = c; ({ el, icon } = c);
    live.bring = shared('bring', () => drawBring()); live.outof = shared('outof', () => drawOutof());
    carryOver();
    for (const k of ['codes', 'roster', 'details', 'bring', 'outof', 'packing']) box[k] = el('div', { class: 'block' });
    box.codes.classList.add('cabin-hero');
    box.bringLeft = el('p', { class: 'muted num' }); box.outofLeft = el('p', { class: 'muted num' });
    box.filter = el('div', { class: 'seg' }, [['all', 'Everyone'], ['mine', 'Mine']].map(([v, t]) => el('button', { 'data-v': v, onclick: () => { core.local.set('cabin.mine', v === 'mine'); drawBring(); } }, t)));
    const who = el('select', { class: 'input', id: 'cabin-who' }, core.adults().map((p) => el('option', { value: p.name, selected: p.name === me() }, p.name === me() ? p.name + ' (you)' : p.name)));
    const bring = el('section', { class: 'block' }, el('div', { class: 'block-head' }, el('h2', {}, 'Bring list'), box.bringLeft),
      addForm('Thing to bring', 'What should we bring?', (item) => {
        const person = who.value;
        if (person !== me() && core.local.get('cabin.mine', false)) core.toast('Added for ' + person + '.');
        return live.bring.add({ item, person, done: false });
      }, el('div', { class: 'cabin-who' }, el('label', { for: 'cabin-who' }, 'Who brings it?'), who)),
      box.filter, box.bring);
    const outof = el('section', { class: 'block' }, el('div', { class: 'block-head' }, el('h2', {}, 'We\'ve run out of'), box.outofLeft),
      el('p', { class: 'muted' }, 'The food shopping is done. This is for topping up. Drag the dots to change the order.'),
      addForm('Thing we ran out of', 'Milk, coffee, nappies', (item) => live.outof.add({ item, added_by: me(), done: false })), box.outof);
    box.nav = el('div', { class: 'seg cabin-nav', role: 'group', 'aria-label': 'Cabin pages' }, SUBS.map(([id, name, ic]) => el('button', { 'data-id': id, onclick: () => location.replace('#cabin/' + id) }, icon(ic, 18), name)));
    box['page-house'] = el('div', { class: 'cabin-page' }, box.codes, box.roster, box.details);
    // Before the trip people plan what to bring; at the cabin they need the top-up list first.
    box['page-lists'] = el('div', { class: 'cabin-page cabin-two' }, core.fmt.iso() < core.TRIP.first ? [bring, outof] : [outof, bring]);
    box['page-packing'] = el('div', { class: 'cabin-page' }, el('section', { class: 'block' }, el('h2', {}, 'My packing list'), el('p', { class: 'muted' }, 'Only you can see this. It is saved on this phone.'),
      box.packing, addForm('Thing to pack', 'Add your own', (name) => { lastGone = null; savePack((x) => { x.added.push({ id: 'own-' + Date.now() + Math.random().toString(36).slice(2, 6), name, bag }); }); })));
    root.append(el('h1', {}, 'Cabin'), box.nav, box['page-house'], box['page-lists'], box['page-packing'],
      lookSwitch(),
      el('footer', { class: 'cabin-foot' }, el('a', { class: 'btn quiet', href: '#games' }, icon('gamepad-2'), 'Games'), el('button', { class: 'btn quiet', onclick: signOut }, icon('log-out'), 'Sign out')));
    open('house'); redraw();
    document.addEventListener('visibilitychange', () => { if (document.hidden) { live.bring.flush(); live.outof.flush(); } });
  },
  update(state) { if (!state || !root) return; live.bring.settle(); live.outof.settle(); redraw(); },
  show(param) {
    const next = SUBS.some(([id]) => id === param) ? param : ALIAS[param] || 'house', changed = next !== sub;
    open(next);
    if (param === 'roster' || param === 'duties') box.roster.scrollIntoView();
    else if (param === 'bring' || param === 'outof') box[param].parentElement.scrollIntoView();
    else if (changed) scrollTo(0, 0);
  },
  hide() { live.bring.flush(); live.outof.flush(); },
};
