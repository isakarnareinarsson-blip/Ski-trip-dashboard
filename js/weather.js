// Weather from Open-Meteo (open-meteo.com, no key needed). Values the model does not have stay null.
import { local, fmt, ApiError } from './core.js';

// Heights from Kartverket's terrain model.
export const PLACES = {
  cabin: { name: 'Cabin', lat: 61.3327, lng: 12.1777, elevation: 717 },
  top: { name: 'Top', lat: 61.3077, lng: 12.173, elevation: 1130 },
};
const API = 'https://api.open-meteo.com/v1/forecast?';
const HOUR = 36e5, FRESH = 20 * 60e3, RETRY = 60e3, RANGE = 14 * 24 * HOUR;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const at = (list, i) => num(list?.[i]);
const iso = (unix) => new Date(unix * 1000).toISOString();
const sum = (list) => (list.length && list.every((v) => v != null) ? Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10 : null);

/** Wind chill, the formula used by MET Norway. Temperature in C, wind in m/s.
 *  In calm air (under 5 km/h) it uses Environment Canada's version, so there is no sudden jump. */
export function windChill(temp, wind) {
  if (temp == null || wind == null) return null;
  const v = wind * 3.6;
  if (temp > 10) return temp;
  if (v < 5) return Math.min(temp, Math.round((temp + ((-1.59 + 0.1345 * temp) / 5) * v) * 10) / 10);
  const p = v ** 0.16;
  return Math.min(temp, Math.round((13.12 + 0.6215 * temp - 11.37 * p + 0.3965 * temp * p) * 10) / 10);
}

async function get(params) {
  let r;
  try { r = await fetch(API + new URLSearchParams(params), { signal: AbortSignal.timeout(10000) }); }
  catch { throw new ApiError('offline'); }
  if (!r.ok) throw new ApiError('weather');
  return r.json().catch(() => { throw new ApiError('weather'); });
}

function shape(d) {
  const h = d.hourly || {}, c = d.current || {}, y = d.daily || {};
  const row = (time, src, i) => {
    const pick = (k) => (i == null ? num(src[k]) : at(src[k], i));
    const temp = pick('temperature_2m'), wind = pick('wind_speed_10m');
    return {
      time, temp, feels: windChill(temp, wind), wind, gust: pick('wind_gusts_10m'), code: pick('weather_code'),
      snowfall: pick('snowfall'), visibility: pick('visibility'), isDay: pick('is_day'), depth: pick('snow_depth'),
    };
  };
  const hours = (h.time || []).map((t, i) => row(iso(t), h, i));
  const cold = {};
  for (const x of hours) { if (x.feels != null) { const k = fmt.iso(x.time); cold[k] = Math.min(cold[k] ?? 99, x.feels); } }
  const days = (y.time || []).map((t, i) => {
    const date = fmt.iso(t * 1000);
    return {
      date, code: at(y.weather_code, i), max: at(y.temperature_2m_max, i), min: at(y.temperature_2m_min, i), feelsMin: cold[date] ?? null,
      snow: at(y.snowfall_sum, i), wind: at(y.wind_speed_10m_max, i), gust: at(y.wind_gusts_10m_max, i),
      sunrise: at(y.sunrise, i) ? iso(y.sunrise[i]) : null, sunset: at(y.sunset, i) ? iso(y.sunset[i]) : null,
    };
  });
  return { current: c.time ? row(iso(c.time), c) : null, hours, days };
}

/** Turn the saved copy into what matters right now, so an old copy never shows past hours as the future. */
function view(saved, stale) {
  const now = Date.now(), today = fmt.iso();
  const time = (h) => +new Date(h.time);
  const hours = saved.hours.filter((h) => time(h) > now - HOUR);
  let current = saved.current;
  if (!current || now - time(current) > 1.5 * HOUR) current = hours[0] || null;
  // An hourly snowfall value covers the hour before its time.
  const past = saved.hours.filter((h) => time(h) <= now && time(h) > now - 24 * HOUR);
  const next = saved.hours.filter((h) => time(h) > now && time(h) <= now + 24 * HOUR);
  const depth = hours[0]?.depth ?? null;
  return {
    current, hours, allHours: saved.hours, days: saved.days.filter((d) => d.date >= today),
    snowDepth: depth == null ? null : Math.round(depth * 100),
    snowLast24: past.length === 24 ? sum(past.map((h) => h.snowfall)) : null,
    snowNext24: next.length === 24 ? sum(next.map((h) => h.snowfall)) : null,
    fetchedAt: saved.fetchedAt, stale,
  };
}

const running = {}, failedAt = {};
/** Forecast for 'cabin' or 'top'. Throws ApiError only when there is no saved copy to show. */
export async function forecast(placeId) {
  const p = PLACES[placeId], key = 'weather2.' + placeId, saved = local.get(key);
  if (saved && Date.now() - new Date(saved.fetchedAt) < FRESH) return view(saved, false);
  if (saved && Date.now() - (failedAt[placeId] || 0) < RETRY) return view(saved, true);
  running[placeId] ||= get({
    latitude: p.lat, longitude: p.lng, elevation: p.elevation, timezone: 'Europe/Oslo', timeformat: 'unixtime',
    wind_speed_unit: 'ms', forecast_days: 14, past_days: 1,
    current: 'temperature_2m,wind_speed_10m,wind_gusts_10m,weather_code,snowfall,is_day',
    hourly: 'temperature_2m,weather_code,snowfall,wind_speed_10m,wind_gusts_10m,visibility,snow_depth,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset',
  }).then((d) => {
    const fresh = { ...shape(d), fetchedAt: new Date().toISOString() };
    local.set(key, fresh); delete failedAt[placeId]; return fresh;
  }).finally(() => { delete running[placeId]; });
  try { return view(await running[placeId], false); }
  catch (e) { failedAt[placeId] = Date.now(); if (saved) return view(saved, true); throw e; }
}

const SKY = [
  [[0], 'Clear', 'sun'], [[1], 'Mostly clear', 'sun'], [[2], 'Partly cloudy', 'cloud-sun'], [[3], 'Cloudy', 'cloud'],
  [[45, 48], 'Fog', 'cloud-fog'], [[51, 53, 55], 'Drizzle', 'cloud-rain'], [[56, 57], 'Freezing drizzle', 'cloud-rain'],
  [[61], 'Light rain', 'cloud-rain'], [[63], 'Rain', 'cloud-rain'], [[65], 'Heavy rain', 'cloud-rain'], [[66, 67], 'Freezing rain', 'cloud-rain'],
  [[71], 'Light snow', 'cloud-snow'], [[73], 'Snow', 'cloud-snow'], [[75], 'Heavy snow', 'cloud-snow'], [[77], 'Snow grains', 'cloud-snow'],
  [[80, 81], 'Rain showers', 'cloud-rain'], [[82], 'Heavy rain showers', 'cloud-rain'],
  [[85], 'Snow showers', 'cloud-snow'], [[86], 'Heavy snow showers', 'cloud-snow'], [[95, 96, 99], 'Thunderstorm', 'cloud-lightning'],
];
/** Weather code to words and an icon name from icons.js. */
export function describe(code) {
  const hit = SKY.find(([codes]) => codes.includes(code));
  return hit ? { text: hit[1], icon: hit[2] } : { text: 'Unknown', icon: 'info' };
}

const EMPTY = { temp: null, code: null, snowfall: null, wind: null };
/** Weather at each point at the time you pass it: along([{ name, lat, lng, at }]). Never throws. */
export async function along(points) {
  const now = Date.now(), store = local.get('weather2.along', {});
  const jobs = points.map((p) => {
    const t = p.at == null ? now : +new Date(p.at);
    const hour = Math.round(t / HOUR) * HOUR;
    const ok = Number.isFinite(p.lat) && Number.isFinite(p.lng) && hour > now - 24 * HOUR && hour < now + RANGE;
    return { p, hour, ok, key: ok && `${p.lat.toFixed(2)},${p.lng.toFixed(2)},${hour}` };
  });
  const need = [...new Map(jobs.filter((j) => j.ok && !(now - store[j.key]?.got < FRESH)).map((j) => [j.key, j])).values()];
  if (need.length && !(now - failedAt.along < RETRY)) {
    try {
      const stamp = (t) => new Date(t).toISOString().slice(0, 16);
      const spots = [...new Map(need.map((j) => [j.p.lat.toFixed(2) + ',' + j.p.lng.toFixed(2), j.p])).entries()];
      const d = await get({
        latitude: spots.map(([, p]) => p.lat.toFixed(4)).join(), longitude: spots.map(([, p]) => p.lng.toFixed(4)).join(),
        hourly: 'temperature_2m,weather_code,snowfall,wind_speed_10m', wind_speed_unit: 'ms', timeformat: 'unixtime', timezone: 'GMT',
        start_hour: stamp(Math.min(...need.map((j) => j.hour))), end_hour: stamp(Math.max(...need.map((j) => j.hour))),
      });
      const list = Array.isArray(d) ? d : [d];
      for (const j of need) {
        const h = list[spots.findIndex(([k]) => j.key.startsWith(k + ','))]?.hourly, i = h?.time?.indexOf(j.hour / 1000) ?? -1;
        if (i >= 0) store[j.key] = { got: now, temp: at(h.temperature_2m, i), code: at(h.weather_code, i), snowfall: at(h.snowfall, i), wind: at(h.wind_speed_10m, i) };
      }
      delete failedAt.along;
      for (const k of Object.keys(store)) if (now - store[k].got > 48 * HOUR) delete store[k];
      local.set('weather2.along', store);
    } catch { failedAt.along = Date.now(); }
  }
  return jobs.map((j) => {
    const { got, ...w } = store[j.key] || {};
    return { ...j.p, ...EMPTY, ...w, stale: j.ok && !(now - got < FRESH) };
  });
}
