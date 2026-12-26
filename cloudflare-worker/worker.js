/**
 * Cloudflare Worker — בדרך Backend (100% Free Tier, Zero Credit Card)
 *
 * 1. TomTom Live-Traffic Proxy (hides env.TOMTOM_API_KEY completely):
 *    GET  /health
 *    POST /matrix
 *    GET  /route?locations=lat,lon:lat,lon&departAt=now&avoid=tollRoads
 *    GET  /traffic-tile/{z}/{x}/{y}.png
 *
 * 2. Optional Live Event Sync & Live Cars on Map (requires KV binding: BADERECH_KV):
 *    POST /api/live/:eventId   -> publish opt-in driver GPS position (auto-expires after 4 hours)
 *    GET  /api/live/:eventId   -> read active cars for that event
 *    DELETE /api/live/:eventId/:carId -> stop sharing immediately
 *    GET  /api/events/:eventId -> read shared event state (RSVPs)
 *    PUT  /api/events/:eventId -> update shared event state (7-day TTL)
 */

const TOMTOM_BASE = 'https://api.tomtom.com';
const COORDS_RE = /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?(:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?){1,14}$/;
const TILE_RE = /^\/traffic-tile\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/;
const LIVE_RE = /^\/api\/live\/([a-zA-Z0-9_-]{8,64})$/;
const LIVE_DEL_RE = /^\/api\/live\/([a-zA-Z0-9_-]{8,64})\/([a-zA-Z0-9_-]{4,48})$/;
const EVENT_RE = /^\/api\/events\/([a-zA-Z0-9_-]{8,64})$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const LIVE_TTL_SECONDS = 4 * 60 * 60;      // 4 hours auto-expiry for privacy
const EVENT_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days auto-expiry for events
const STALE_CAR_MS = 10 * 60 * 1000;       // hide cars inactive for > 10 minutes

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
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

function validLatLng(lat, lng) {
  return typeof lat === 'number' && typeof lng === 'number'
    && Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '*';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Optional strict origin allowlist
    if (env.ALLOWED_ORIGINS) {
      const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
      const reqOrigin = request.headers.get('Origin') || '';
      if (reqOrigin && allowed.length > 0 && !allowed.includes(reqOrigin)) {
        return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
      }
    }

    // 1. Health check (reports which features are enabled)
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        service: 'baderech-traffic-proxy',
        traffic: !!env.TOMTOM_API_KEY,
        liveSync: !!env.BADERECH_KV,
      }, 200, origin);
    }

    // 2. Live Cars on Map (POST / GET / DELETE)
    const liveMatch = url.pathname.match(LIVE_RE);
    if (liveMatch) {
      if (!env.BADERECH_KV) {
        return jsonResponse({ error: 'BADERECH_KV binding not configured' }, 503, origin);
      }
      const kvKey = `live:${liveMatch[1]}`;

      if (request.method === 'GET') {
        const raw = await env.BADERECH_KV.get(kvKey, 'json');
        const mapObj = raw && typeof raw === 'object' ? raw : {};
        const now = Date.now();
        const cars = Object.values(mapObj).filter(
          (c) => c && typeof c.updatedAt === 'number' && now - c.updatedAt <= STALE_CAR_MS
        );
        return jsonResponse({ cars, serverTime: now }, 200, origin);
      }

      if (request.method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body || !validLatLng(body.lat, body.lng)) {
          return jsonResponse({ error: 'Invalid coordinates' }, 400, origin);
        }
        const carId = String(body.carId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        const name = String(body.name || '').trim().slice(0, 40);
        if (!carId || !name) {
          return jsonResponse({ error: 'carId and name are required' }, 400, origin);
        }
        const color = HEX_COLOR_RE.test(String(body.color || '')) ? body.color : '#1d4ed8';
        const heading = typeof body.heading === 'number' && Number.isFinite(body.heading) ? body.heading : null;

        const existing = (await env.BADERECH_KV.get(kvKey, 'json')) || {};
        const now = Date.now();
        // Prune stale cars on write
        for (const k of Object.keys(existing)) {
          if (!existing[k] || now - existing[k].updatedAt > STALE_CAR_MS) delete existing[k];
        }
        // Cap at 20 concurrent cars per event
        if (!existing[carId] && Object.keys(existing).length >= 20) {
          return jsonResponse({ error: 'Event car limit reached' }, 429, origin);
        }

        existing[carId] = {
          carId,
          name,
          color,
          lat: Number(body.lat.toFixed(6)),
          lng: Number(body.lng.toFixed(6)),
          heading,
          updatedAt: now,
        };
        await env.BADERECH_KV.put(kvKey, JSON.stringify(existing), { expirationTtl: LIVE_TTL_SECONDS });
        return jsonResponse({ ok: true, count: Object.keys(existing).length }, 200, origin);
      }
    }

    const liveDelMatch = url.pathname.match(LIVE_DEL_RE);
    if (liveDelMatch && request.method === 'DELETE') {
      if (!env.BADERECH_KV) return jsonResponse({ error: 'BADERECH_KV binding not configured' }, 503, origin);
      const kvKey = `live:${liveDelMatch[1]}`;
      const existing = (await env.BADERECH_KV.get(kvKey, 'json')) || {};
      delete existing[liveDelMatch[2]];
      await env.BADERECH_KV.put(kvKey, JSON.stringify(existing), { expirationTtl: LIVE_TTL_SECONDS });
      return jsonResponse({ ok: true }, 200, origin);
    }

    // 3. Shared Event Live Sync (GET / PUT)
    const eventMatch = url.pathname.match(EVENT_RE);
    if (eventMatch) {
      if (!env.BADERECH_KV) {
        return jsonResponse({ error: 'BADERECH_KV binding not configured' }, 503, origin);
      }
      const kvKey = `event:${eventMatch[1]}`;
      if (request.method === 'GET') {
        const data = await env.BADERECH_KV.get(kvKey, 'json');
        if (!data) return jsonResponse({ error: 'Event not found' }, 404, origin);
        return jsonResponse(data, 200, origin);
      }
      if (request.method === 'PUT') {
        const text = await request.text();
        if (text.length > 32000) return jsonResponse({ error: 'Payload too large' }, 413, origin);
        let parsed;
        try { parsed = JSON.parse(text); } catch { return jsonResponse({ error: 'Invalid JSON' }, 400, origin); }
        parsed.updatedAt = Date.now();
        await env.BADERECH_KV.put(kvKey, JSON.stringify(parsed), { expirationTtl: EVENT_TTL_SECONDS });
        return jsonResponse({ ok: true, updatedAt: parsed.updatedAt }, 200, origin);
      }
    }

    // 4. TomTom Proxy endpoints (require env.TOMTOM_API_KEY)
    if (!env.TOMTOM_API_KEY) {
      return jsonResponse({ error: 'TOMTOM_API_KEY secret is not configured' }, 500, origin);
    }
    const key = encodeURIComponent(env.TOMTOM_API_KEY);

    if (url.pathname === '/matrix' && request.method === 'POST') {
      const bodyText = await request.text();
      if (bodyText.length > 16000) return jsonResponse({ error: 'Payload too large' }, 413, origin);
      const upstream = await fetch(`${TOMTOM_BASE}/routing/matrix/2?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyText,
      });
      return new Response(await upstream.text(), {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
      });
    }

    if (url.pathname === '/route' && request.method === 'GET') {
      const locations = url.searchParams.get('locations') || '';
      if (!COORDS_RE.test(locations)) return jsonResponse({ error: 'Invalid locations parameter' }, 400, origin);
      const params = new URLSearchParams({
        key: env.TOMTOM_API_KEY,
        traffic: 'true',
        travelMode: 'car',
        routeType: 'fastest',
        departAt: url.searchParams.get('departAt') || 'now',
        computeTravelTimeFor: 'all',
      });
      if (url.searchParams.get('avoid') === 'tollRoads') params.set('avoid', 'tollRoads');
      const upstream = await fetch(`${TOMTOM_BASE}/routing/1/calculateRoute/${locations}/json?${params.toString()}`);
      return new Response(await upstream.text(), {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
      });
    }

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
