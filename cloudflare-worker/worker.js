/**
 * Cloudflare Worker — Secure TomTom Live-Traffic Proxy for בדרך
 * Keeps TOMTOM_API_KEY strictly inside Cloudflare encrypted Secrets (never exposed to APK or GitHub!).
 *
 * Allowed endpoints only:
 *   GET  /health
 *   POST /matrix
 *   GET  /route?locations=lat,lon:lat,lon&departAt=now&avoid=tollRoads
 *   GET  /traffic-tile/{z}/{x}/{y}.png
 */

const TOMTOM_BASE = 'https://api.tomtom.com';
const COORDS_RE = /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?(:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?){1,14}$/;
const TILE_RE = /^\/traffic-tile\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
  };
}

function jsonResponse(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin),
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '*';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (!env.TOMTOM_API_KEY) {
      return jsonResponse({ error: 'TOMTOM_API_KEY secret is not configured' }, 500, origin);
    }

    // Optional strict origin check: set ALLOWED_ORIGINS="https://www.roeetal.com,https://appassets.androidplatform.net"
    if (env.ALLOWED_ORIGINS) {
      const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
      const reqOrigin = request.headers.get('Origin') || '';
      if (reqOrigin && allowed.length > 0 && !allowed.includes(reqOrigin)) {
        return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
      }
    }

    const key = encodeURIComponent(env.TOMTOM_API_KEY);

    // 1. Health check
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'baderech-traffic-proxy' }, 200, origin);
    }

    // 2. Matrix Routing v2
    if (url.pathname === '/matrix' && request.method === 'POST') {
      const bodyText = await request.text();
      if (bodyText.length > 16000) {
        return jsonResponse({ error: 'Payload too large' }, 413, origin);
      }
      const upstream = await fetch(`${TOMTOM_BASE}/routing/matrix/2?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyText,
      });
      const text = await upstream.text();
      return new Response(text, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...corsHeaders(origin),
        },
      });
    }

    // 3. Calculate Route
    if (url.pathname === '/route' && request.method === 'GET') {
      const locations = url.searchParams.get('locations') || '';
      if (!COORDS_RE.test(locations)) {
        return jsonResponse({ error: 'Invalid locations parameter' }, 400, origin);
      }
      const params = new URLSearchParams({
        key: env.TOMTOM_API_KEY,
        traffic: 'true',
        travelMode: 'car',
        routeType: 'fastest',
        departAt: url.searchParams.get('departAt') || 'now',
        computeTravelTimeFor: 'all',
      });
      if (url.searchParams.get('avoid') === 'tollRoads') {
        params.set('avoid', 'tollRoads');
      }
      const upstream = await fetch(`${TOMTOM_BASE}/routing/1/calculateRoute/${locations}/json?${params.toString()}`);
      const text = await upstream.text();
      return new Response(text, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...corsHeaders(origin),
        },
      });
    }

    // 4. Live Traffic Flow Tiles
    const tileMatch = url.pathname.match(TILE_RE);
    if (tileMatch && request.method === 'GET') {
      const [, z, x, y] = tileMatch;
      const upstream = await fetch(`${TOMTOM_BASE}/traffic/map/4/tile/flow/relative/${z}/${x}/${y}.png?key=${key}`);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'Content-Type': upstream.headers.get('Content-Type') || 'image/png',
          'Cache-Control': 'public, max-age=120',
          ...corsHeaders(origin),
        },
      });
    }

    return jsonResponse({ error: 'Not found' }, 404, origin);
  },
};
