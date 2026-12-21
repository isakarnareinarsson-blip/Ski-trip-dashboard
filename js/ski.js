// Ski board: each team logs its day, and the board ranks everyone by vertical metres.
const DAYS = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
const SKI_FROM = '2026-12-27', SKI_TO = '2027-01-01';
const GALDHOPIGGEN = { name: 'Galdhøpiggen', the: 'Galdhøpiggen, Norway\'s highest mountain', height: 2469 };
const EVEREST = { name: 'Mount Everest', the: 'Mount Everest', height: 8849 };

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const plural = (n, word) => `${whole.format(n)} ${word}${n === 1 ? '' : 's'}`;
const listed = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

/** "4 200", "4.200" and "4,200" all mean 4200; "71,5" means 71.5. Empty gives null, nonsense gives NaN. */
export function readNumber(text) {
  const t = String(text).trim().replace(/[\s\u00a0']/g, '');
  if (!t) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ''));
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : NaN;
}

/** Rank teams for one day, or for the whole trip when day is null. Equal metres and runs share a place. */
export function rank(stats, day = null) {
  const teams = new Map();
  for (const s of stats) {
    if ((day && s.day !== day) || (!Number(s.runs) && !Number(s.vertical))) continue;
    const t = teams.get(s.team) || { team: s.team, runs: 0, vertical: 0, top: null, days: 0 };
    t.runs += Number(s.runs); t.vertical += Number(s.vertical); t.days += 1;
    if (s.top_speed != null) t.top = Math.max(t.top ?? 0, Number(s.top_speed));
    teams.set(s.team, t);
  }
  const rows = [...teams.values()].sort((a, b) => b.vertical - a.vertical || b.runs - a.runs || a.team.localeCompare(b.team));
  rows.forEach((r, i) => { const p = rows[i - 1]; r.place = p && p.vertical === r.vertical && p.runs === r.runs ? p.place : i + 1; });
  return rows;
}

export function skiBoard(root, core) {
  const { el, icon, avatar, sheet, act, toast, fmt } = core;
  let state = core.state, mode = null, drawn = '', draft = null, openForm = null;

  const today = () => fmt.iso();
  const myTeam = () => state.people.find((p) => p.name === state.me)?.team || null;
  const members = (team) => state.people.filter((p) => p.team === team);
  const teams = () => [...new Set(state.people.map((p) => p.team).filter(Boolean))];
  const entry = (day) => state.stats.find((s) => s.team === myTeam() && s.day === day && (Number(s.runs) || Number(s.vertical)));
  const sensibleDay = () => { const d = today(); return d < SKI_FROM ? SKI_FROM : d > SKI_TO ? SKI_TO : d; };
  // "Today" during the trip. Before and after it, the latest day anyone logged.
  function boardDay() {
    const d = today();
    if (d >= DAYS[0] && d <= DAYS.at(-1)) return d;
    return state.stats.map((s) => s.day).sort().at(-1) || null;
  }

  /* ---------- entry form, in a sheet so live updates never touch it ---------- */
  function openEntry() {
    const team = myTeam(), shared = members(team).length > 1;
    const saved = entry(sensibleDay());
    const start = draft || { day: sensibleDay(), runs: saved?.runs ?? '', vertical: saved?.vertical ?? '', top: saved?.top_speed ?? '' };
    const typed = new Set(draft?.typed); // fields someone has typed in: never overwrite these
    let busy = false;
    const day = el('select', { class: 'input', id: 'ski-day' }, DAYS.map((d) => el('option', { value: d }, fmt.day(d) + (d === today() ? ' (today)' : ''))));
    day.value = start.day;
    const box = (id, mode, hint) => el('input', { class: 'input num', id, type: 'text', inputmode: mode, autocomplete: 'off', maxlength: '8', placeholder: hint, 'aria-describedby': 'ski-error' });
    const runs = box('ski-runs', 'numeric', 'e.g. 14'), vertical = box('ski-vertical', 'numeric', 'e.g. 4200'), top = box('ski-top', 'decimal', 'Leave empty if unknown');
    const fields = [runs, vertical, top];
    [runs.value, vertical.value, top.value] = [start.runs, start.vertical, start.top].map(String);
    const note = el('p', { class: 'muted small ski-note' }), error = el('p', { class: 'ski-error', id: 'ski-error', role: 'alert' });
    const save = el('button', { class: 'btn wide', type: 'submit' }, 'Save');
    const keep = () => { draft = { day: day.value, runs: runs.value, vertical: vertical.value, top: top.value, typed: [...typed] }; };
    function sync() { // fills in saved numbers, except where someone has typed
      const s = entry(day.value);
      for (const [f, v] of [[runs, s?.runs], [vertical, s?.vertical], [top, s?.top_speed]]) if (!typed.has(f.id)) f.value = v ?? '';
      note.hidden = !s;
      if (s) note.textContent = `Already saved for ${fmt.day(day.value)}: ${plural(s.runs, 'run')}, ${whole.format(s.vertical)} m. Saving replaces it. To clear the day, save 0 runs and 0 metres.`;
      if (!busy) save.textContent = s ? 'Save changes' : 'Save';
    }
    day.addEventListener('change', () => { sync(); if (typed.size) keep(); });
    fields.forEach((f) => f.addEventListener('input', () => { typed.add(f.id); error.textContent = ''; f.removeAttribute('aria-invalid'); keep(); }));
    const fail = (f, msg) => { error.textContent = msg; f.setAttribute('aria-invalid', 'true'); f.focus(); };

    async function submit(e) {
      e.preventDefault();
      if (busy) return;
      const r = readNumber(runs.value), v = readNumber(vertical.value), t = readNumber(top.value);
      if (r == null || !Number.isInteger(r) || r > 100) return fail(runs, 'Runs should be a whole number from 0 to 100.');
      if (v == null || !(v <= 30000)) return fail(vertical, 'Vertical metres should be a number from 0 to 30,000.');
      if (t != null && !(t <= 200)) return fail(top, 'Top speed should be a number up to 200 km/h, or empty.');
      busy = true; save.disabled = true; save.textContent = 'Saving…';
      try {
        await act('stats.set', { day: day.value, runs: r, vertical: Math.round(v), top_speed: t });
        draft = null; close(); toast('Saved.');
      } catch (err) { // said inside the sheet, because a toast would sit behind it
        error.textContent = err?.message === 'offline' ? 'No connection. Your numbers are still here, so try again when you have signal.' : 'That didn\'t save. Please try again.';
        busy = false; save.disabled = false; sync(); }
    }
    const field = (label, input) => el('label', { class: 'field', for: input.id }, label, input);
    const close = sheet(shared ? 'Log our day' : 'Log my day', el('form', { class: 'ski-form', novalidate: true, onsubmit: submit },
      shared && el('p', { class: 'muted' }, `One shared entry for ${listed(members(team).map((p) => p.name))}. Log the pass total once per day.`),
      field('Day', day), el('div', { class: 'ski-pair' }, field('Runs', runs), field('Vertical metres', vertical)), field('Top speed in km/h (optional)', top),
      note, error, save,
      el('p', { class: 'notice small' }, icon('info', 18), el('span', {}, 'The SkiStar app shows runs and vertical metres from your lift pass, even if your phone stayed in the cabin. Top speed is not there. It needs another ski app that was running on your phone.'))));
    openForm = sync;
    save.closest('dialog').addEventListener('close', () => { openForm = null; });
    sync();
  }

  /* ---------- board ---------- */
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Which days' }, ['day', 'trip'].map((m) => el('button', { type: 'button', 'data-mode': m, onclick: () => { mode = m; draw(); } })));
  const head = el('div', { class: 'block-head' }, el('h2', {}, 'Ski board'));
  const body = el('div', { class: 'ski-body' });
  root.append(el('section', { class: 'block ski' }, head, seg, body));

  function row(r, most) {
    const mine = r.team === myTeam();
    return el('li', { class: mine ? 'mine' : null },
      el('span', { class: 'ski-place num', 'aria-label': `Place ${r.place}` }, String(r.place)),
      el('div', { class: 'ski-row' },
        el('div', { class: 'ski-line' }, el('span', { class: 'ski-faces' }, members(r.team).map((p) => avatar(p.name, 28))), el('span', { class: 'ski-name' }, r.team, mine && el('span', { class: 'muted' }, ' (you)')), el('b', { class: 'num' }, whole.format(r.vertical) + ' m')),
        el('div', { class: 'ski-track', 'aria-hidden': 'true' }, el('i', { style: { width: (most ? r.vertical / most * 100 : 0) + '%' } })),
        el('span', { class: 'muted small num' }, plural(r.runs, 'run') + (mode === 'trip' ? ` in ${plural(r.days, 'day')}` : ''))));
  }

  function mountain(share) { // one peak, filled from the bottom up
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 44 36'); s.setAttribute('class', 'ski-peak');
    s.innerHTML = '<path class="off" d="M1 35L16 10l5 5 7-13 15 33z"/><path class="on" d="M1 35L16 10l5 5 7-13 15 33z"/>';
    s.lastChild.style.clipPath = `inset(${(1 - share) * 100}% 0 0 0)`;
    return s;
  }
  function together(rows) {
    const total = rows.reduce((n, r) => n + r.vertical, 0);
    if (!total) return null;
    const peak = total >= EVEREST.height ? EVEREST : GALDHOPIGGEN, times = total / peak.height;
    const text = times >= 1 ? `That is ${one.format(Math.floor(times * 10) / 10)} times the height of ${peak.the}.` : `That is ${Math.max(1, Math.floor(times * 100))}% of the height of ${peak.the}.`;
    const full = Math.floor(times), part = times - full;
    return el('div', { class: 'card ski-total' }, el('p', { class: 'muted' }, 'All of us together'), el('p', { class: 'ski-sum' }, whole.format(total) + ' m'), el('p', {}, text),
      full < 24 && el('div', { class: 'ski-peaks', 'aria-hidden': 'true' }, Array.from({ length: full }, () => mountain(1)), part > .02 && mountain(part)),
      el('p', { class: 'muted small' }, `${peak.name} is ${whole.format(peak.height)} m above sea level.`));
  }

  function draw() {
    if (!state) return;
    const day = boardDay();
    if (!mode && state.stats.length) mode = day && rank(state.stats, day).length ? 'day' : 'trip';
    const m = mode || 'day';
    const key = JSON.stringify([m, day, today(), state.me, state.stats, state.people]);
    if (key === drawn) return;
    drawn = key;
    const team = myTeam(), any = rank(state.stats).length > 0, isToday = day === today();
    head.querySelector('button')?.remove();
    if (team) head.append(el('button', { class: 'btn ski-add', type: 'button', onclick: openEntry }, icon('plus', 18), members(team).length > 1 ? 'Log our day' : 'Log my day'));
    seg.hidden = !any;
    seg.querySelectorAll('button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.mode === m)); b.textContent = b.dataset.mode === 'trip' ? 'Whole trip' : isToday || !day ? 'Today' : fmt.day(day); });

    const rows = any ? rank(state.stats, m === 'trip' ? null : day) : [];
    const shared = teams().filter((t) => members(t).length > 1);
    const parts = [];
    if (!any) parts.push(el('p', { class: 'empty' }, `No ski days logged yet. The first full day is ${fmt.day(SKI_FROM)}. After skiing, each team adds its runs and vertical metres, and the ranking starts.`));
    else if (!rows.length) parts.push(el('p', { class: 'empty' }, 'Nobody has logged today yet.'));
    else {
      parts.push(el('ol', { class: 'rows ski-list' }, rows.map((r) => row(r, rows[0].vertical))));
      const missing = teams().filter((t) => !rows.some((r) => r.team === t));
      if (missing.length) parts.push(el('p', { class: 'muted small' }, `Not logged yet: ${listed(missing)}.`));
      const top = Math.max(...rows.map((r) => r.top ?? 0));
      if (top) parts.push(el('p', { class: 'ski-top' }, icon('trophy', 20), el('span', {}, 'Top speed: ', el('b', {}, `${listed(rows.filter((r) => r.top === top).map((r) => r.team))}, ${one.format(top)} km/h`), '. For honour only, it does not count in the ranking.')));
      parts.push(together(rows));
    }
    parts.push(el('p', { class: 'muted small' }, 'Ranked by vertical metres. If two are level, more runs wins.', shared.map((t) => ` ${listed(members(t).map((p) => p.name))} share one lift pass, so they count as one team and their metres are for the two of them together.`)));
    body.replaceChildren(...parts.filter(Boolean));
  }

  const board = { update(s) { state = s || state; draw(); openForm?.(); } };
  board.update(core.state);
  return board;
}
