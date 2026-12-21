// Returns the current Trysil webcam pictures. SkiStar gives every new picture a new address,
// so the page asks this function for the latest list instead of using a fixed link.
const SRC = 'https://www.skistar.com/en/ski-destinations/trysil/winter-in-trysil/weather-and-slopes/webcams-trysil/WebCamList/';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info' };
let cache: { at: number; body: string } | null = null;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const headers = { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' };
  if (cache && Date.now() - cache.at < 60_000) return new Response(cache.body, { headers });
  try {
    const r = await fetch(SRC, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error('upstream ' + r.status);
    const html = await r.text();
    const cams = html.split('data-webcam-id="').slice(1).map((part) => ({
      id: part.match(/^(\d+)/)?.[1],
      name: part.match(/data-webcam-name="([^"]*)"/)?.[1],
      image: part.match(/WebcamImage\/(\d+)\//)?.[1],
    })).filter((c) => c.id && c.name && c.image);
    if (!cams.length) throw new Error('no cameras found');
    const body = JSON.stringify({ at: new Date().toISOString(), cams });
    cache = { at: Date.now(), body };
    return new Response(body, { headers });
  } catch (e) {
    if (cache) return new Response(cache.body, { headers });
    return new Response(JSON.stringify({ error: String((e as Error).message) }), { status: 502, headers });
  }
});
