// Saves a ping or a reply, then sends it to locked phones as a notification.
// The caller proves who they are with their trip session token, which the database checks.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const TITLES: Record<string, string> = { lunch: 'Lunch?', drinks: 'Drinks?', lastrun: 'Last run?', home: 'Heading home', charger: 'Charger blocked', custom: 'Ping' };
const ANSWERS: Record<string, string> = { coming: 'On my way', ten: '10 minutes', no: "Can't make it" };

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

async function keys() {
  let c = await rpc('trip_push_config');
  if (!c.public) {
    const k = webpush.generateVAPIDKeys();
    c = await rpc('trip_push_config', { p_public: k.publicKey, p_private: k.privateKey });
  }
  return c;
}

type Sub = { endpoint: string; p256dh: string; auth: string; person: string };
async function send(subs: Sub[], message: unknown) {
  const c = await keys();
  const reached = new Set<string>();
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(message), {
        TTL: 3600, urgency: 'high', timeout: 8000,
        vapidDetails: { subject: 'https://isakarnareinarsson-blip.github.io', publicKey: c.public, privateKey: c.private },
      });
      reached.add(s.person);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await rpc('trip_push_drop', { p_endpoint: s.endpoint });
      else console.error('push failed', code);
    }
  }));
  return [...reached];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const b = await req.json();
    if (b.type === 'init') return json({ public: (await keys()).public });
    if (b.type === 'ping') {
      const { ping, subs } = await rpc('trip_ping_create', { p_token: b.token, p: b.ping ?? {} });
      const where = [ping.place, ping.at_time].filter(Boolean).join(' at ');
      const reached = await send(subs, { title: `${ping.sender}: ${TITLES[ping.kind]}`, body: [where, ping.note].filter(Boolean).join('. ') || 'Tap to answer', url: `./#crew/${ping.id}`, tag: ping.id });
      return json({ ping, reached });
    }
    if (b.type === 'reply') {
      const r = await rpc('trip_reply_create', { p_token: b.token, p_ping: b.ping_id, p_answer: b.answer });
      const reached = await send(r.subs, { title: `${r.me}: ${ANSWERS[b.answer]}`, body: `${TITLES[r.ping.kind]} ${r.ping.place}`.trim(), url: `./#crew/${r.ping.id}`, tag: `${r.ping.id}-${r.me}` });
      return json({ ok: true, reached });
    }
    return json({ error: 'unknown type' }, 400);
  } catch (e) {
    const m = String((e as Error).message);
    return json({ error: m }, m.includes('not_signed_in') ? 401 : 400);
  }
});
