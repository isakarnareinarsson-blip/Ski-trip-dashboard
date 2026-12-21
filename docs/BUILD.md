# How this app is built

Plain HTML, CSS and JavaScript modules. No build step. Hosted on GitHub Pages at `/Ski-trip-dashboard/`, so every path is relative. **The repo is public: never write the address, codes, Wi-Fi, group code or tokens into it.** All private data comes from the locked database after login.

## Sections
`js/app.js` loads `js/views/<id>.js` the first time a tab opens. A section is
`export default { mount(root, core), update(state), show(param), hide() }`. Only `mount` is required; `param` is what follows `#id/`. `update` runs on every data change (about every 30 s), so never wipe a form someone is typing in. Everything shared is in `js/core.js`; read it first. Section styles go in `css/<id>.css`, scoped under `.view-<id>` (sheets sit outside the view, so prefix those classes with the section name).

## Rules
- Phone first (375 px wide, gloves on, bright sun): touch targets 44 px or more, body text 16 px, no sideways scrolling. Must also look right at 1280 px.
- Two looks, chosen per phone and set as `data-look` on `<html>`: `live` (standard: real webcam on Today, black on white, ruled lists) and `piste` (drawn piste map, blue and white, boxes). Tokens are in `css/look.css`, components in `css/base.css`. Use tokens only, so both looks work. No emojis, no gradients except the photo shade, no small uppercase labels, no coloured side stripes.
- Plain, short English. Say what happens. No em dashes in text people read.
- User text goes in through `el()`, never `innerHTML`.
- Handle empty, loading, error and offline. Never invent live data: if something is an estimate or could not be fetched, say so.
- Times are Europe/Oslo.

## Practice mode
On localhost, `?mock` uses made-up data from `dev/mock.js` (not in git). Use it for all testing.

## Module contracts
**`js/data/out.js`, `js/data/home.js`** each `export default { id, title, km, from, to, segments: [{ kmStart, kmEnd, hours, climb, line: [[lat, lng], ...] }], ferry: { km, name, departs, arrives, queueBy, extraMin, note }, stations: [...] }`. `km` counts driving kilometres from the start; the ferry adds 0 km. `departs`, `arrives`, `queueBy` are ISO strings with offset. `climb` is an energy multiplier (1 = normal). A station: `{ id, name, operator, lat, lng, km, detourMin, kw, plugs, clever: true|false|null, price, currency, use, checked, source }`. Unknown values are `null`, never guesses. `line` has at most about 150 points per segment.

**`js/planner.js`** (pure, no DOM) exports `CARS`, `ROUTES`, `plan()`, `nextChargers()`:
- `CARS = { xc40: { name, kwh, range, curve }, id4: {...} }`
- `ROUTES = { out, home }`
- `plan(routeId, { cars: [{ id, range, soc }], blocked: [stationId], fromKm = 0, at = null, preferClever = true, minArrive = 20 (steps down to 15 or 10 with a warning when it must), minEnd = 20 })` returns `{ ok, reason, leaveAt, arriveAt, queueAt, spareMin, chargeMin, driveMin, stops: [{ station, arriveAt, leaveAt, minutes, cars: { xc40: { from, to, minutes } } }], end: { xc40: soc }, atFerry: { xc40: soc }, warnings: [string] }`. Dates are `Date` objects. With `at = null` it works backwards from the ferry queue deadline; with `at` set it works forwards from that moment and place. Cars drive in convoy and share stops.
- `nextChargers(routeId, { km, carId, range, soc, blocked })` returns `[{ station, distanceKm, arriveSoc, safe }]`, nearest first.

**`js/weather.js`** exports `PLACES` (`cabin`, `top`), `forecast(placeId)` returning `{ current: { time, temp, feels, wind, gust, code, snowfall }, hours: [{ time, temp, feels, wind, gust, code, snowfall }], days: [{ date, code, max, min, feelsMin, snow, wind }], snowDepth (cm or null), fetchedAt, stale }`, `describe(code)` returning `{ text, icon }`, and `along(points)` for `[{ name, lat, lng, at }]` returning the same points plus `{ temp, code, snowfall, wind, stale }`.

**`js/ski.js`** exports `skiBoard(root, core)` returning `{ update(state) }`.

**`js/notify.js`** exports `status()` returning `'on' | 'off' | 'blocked' | 'needs-install' | 'unsupported'`, and `enable(core)` (call it from a tap) and `disable(core)`.

## Charging on the way
Drive never locks the group to fixed chargers. "We need to charge" (`chargeSheet` in `js/views/drive.js`) calls `bestChargers()` in `js/planner.js`, which ranks what is in reach from the position and battery levels given. The full plan is only a rough guide for the leaving time. `startAt` in `js/data/out.js` is when the group wants to leave.
