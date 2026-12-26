/* Geocoding module using OpenStreetMap Nominatim with caching and rate protection */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
  const searchCache = new Map();
  const reverseCache = new Map();
  let lastRequestTs = 0;

  async function throttle() {
    const now = Date.now();
    const gap = now - lastRequestTs;
    if (gap < 300) {
      await new Promise((resolve) => setTimeout(resolve, 300 - gap));
    }
    lastRequestTs = Date.now();
  }

  function formatDisplayAddress(item) {
    const a = item.address || {};
    const parts = [];

    const road = a.road || a.pedestrian || a.street || a.neighbourhood;
    const house = a.house_number;
    if (road) {
      parts.push(house ? `${road} ${house}` : road);
    } else if (item.name) {
      parts.push(item.name);
    }

    const city = a.city || a.town || a.village || a.municipality || a.suburb;
    if (city && !parts.includes(city)) {
      parts.push(city);
    }

    if (parts.length > 0) {
      return parts.join(', ');
    }

    return (item.display_name || '')
      .split(',')
      .slice(0, 3)
      .map((s) => s.trim())
      .join(', ');
  }

  function parseCoordsQuery(query) {
    const match = query.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
  }

  function validLatLng(lat, lng) {
    return (
      Number.isFinite(lat) && Number.isFinite(lng) &&
      lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
    );
  }

  /**
   * Parses coordinates (and optional label/query) from pasted Google Maps, Waze, or geo: links.
   * Pure client-side parsing — 100% free, zero API keys or tracking requests.
   */
  function parseMapLink(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;

    // Extract first URL or geo: URI if pasted alongside WhatsApp text
    const urlMatch = text.match(/(https?:\/\/[^\s]+|geo:[^\s]+)/i);
    const candidate = urlMatch ? urlMatch[1] : text;

    // geo:lat,lng
    const geoMatch = candidate.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i);
    if (geoMatch) {
      const lat = Number(geoMatch[1]);
      const lng = Number(geoMatch[2]);
      if (validLatLng(lat, lng)) {
        return { lat, lng, source: 'מיקום', label: '' };
      }
    }

    let url;
    try {
      url = new URL(candidate);
    } catch {
      return null;
    }

    const host = url.hostname.toLowerCase();
    const isWaze = host.includes('waze.com');
    const isGmaps =
      host.includes('google.') && (url.pathname.includes('/maps') || host.startsWith('maps.'));

    if (!isWaze && !isGmaps) return null;

    const source = isWaze ? 'Waze' : 'Google Maps';
    let label = '';

    // 1. Waze ll= or to=ll.lat,lng
    if (isWaze) {
      const ll = url.searchParams.get('ll') || '';
      const to = url.searchParams.get('to') || '';
      const llMatch = ll.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/)
        || to.match(/ll\.(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
      if (llMatch) {
        const lat = Number(llMatch[1]);
        const lng = Number(llMatch[2]);
        if (validLatLng(lat, lng)) {
          return { lat, lng, source, label: '' };
        }
      }
      const q = url.searchParams.get('q');
      if (q) {
        return { query: q.trim(), source };
      }
      return null;
    }

    // 2. Google Maps !3dLAT!4dLNG exact pin coordinates (most accurate!)
    const decodedFull = decodeURIComponent(url.pathname + url.search + url.hash);
    const pinMatch = decodedFull.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);

    // Optional place name in /maps/place/NAME/...
    const placeMatch = url.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (placeMatch) {
      try {
        label = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
      } catch {}
    }

    if (pinMatch) {
      const lat = Number(pinMatch[1]);
      const lng = Number(pinMatch[2]);
      if (validLatLng(lat, lng)) {
        return { lat, lng, source, label };
      }
    }

    // 3. Google Maps ?query= / ?q= / ?ll= / ?destination=
    for (const param of ['query', 'q', 'll', 'destination', 'origin']) {
      const val = url.searchParams.get(param);
      if (!val) continue;
      const c = parseCoordsQuery(val);
      if (c) return { lat: c.lat, lng: c.lng, source, label };
    }

    // 4. Google Maps /@LAT,LNG,ZOOM
    const atMatch = url.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
      const lat = Number(atMatch[1]);
      const lng = Number(atMatch[2]);
      if (validLatLng(lat, lng)) {
        return { lat, lng, source, label };
      }
    }

    // 5. Fallback text query from ?q= or ?query=
    const textQ = url.searchParams.get('query') || url.searchParams.get('q');
    if (textQ) {
      return { query: textQ.trim(), source };
    }

    return null;
  }

  async function searchAddress(query, signal) {
    const trimmed = (query || '').trim();
    if (trimmed.length < 2) return [];

    // Direct lat,lng paste support
    const coords = parseCoordsQuery(trimmed);
    if (coords) {
      return [
        {
          label: `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`,
          sublabel: 'קואורדינטות מדויקות',
          address: `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`,
          lat: coords.lat,
          lng: coords.lng,
          type: 'coords',
        },
      ];
    }

    // Direct Google Maps / Waze / geo: link support
    const parsedLink = parseMapLink(trimmed);
    if (parsedLink && parsedLink.lat !== undefined) {
      const resolvedAddr = await reverseGeocode(parsedLink.lat, parsedLink.lng);
      return [
        {
          label: parsedLink.label || resolvedAddr,
          sublabel: `מקישור ${parsedLink.source} · ${parsedLink.lat.toFixed(5)}, ${parsedLink.lng.toFixed(5)}`,
          address: resolvedAddr,
          lat: parsedLink.lat,
          lng: parsedLink.lng,
          type: 'link',
        },
      ];
    }
    const effectiveQuery = parsedLink && parsedLink.query ? parsedLink.query : trimmed;

    const cacheKey = trimmed.toLowerCase();
    if (searchCache.has(cacheKey)) {
      return searchCache.get(cacheKey);
    }

    await throttle();

    // Bias search to Israel while still allowing global queries
    const params = new URLSearchParams({
      q: effectiveQuery,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '6',
      'accept-language': 'he,en',
      countrycodes: 'il',
    });

    const url = `${NOMINATIM_BASE}/search?${params.toString()}`;
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`שגיאה בחיפוש כתובת (${res.status})`);
    }
    let data = await res.json();

    // If no result in Israel, retry globally
    if (!Array.isArray(data) || data.length === 0) {
      params.delete('countrycodes');
      const globalRes = await fetch(`${NOMINATIM_BASE}/search?${params.toString()}`, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (globalRes.ok) {
        data = await globalRes.json();
      }
    }

    const results = (data || []).map((item) => {
      const short = formatDisplayAddress(item);
      return {
        label: short,
        sublabel: item.display_name || short,
        address: short,
        lat: Number(item.lat),
        lng: Number(item.lon),
        type: item.type || 'place',
      };
    });

    searchCache.set(cacheKey, results);
    return results;
  }

  async function reverseGeocode(lat, lng) {
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (reverseCache.has(key)) {
      return reverseCache.get(key);
    }

    try {
      await throttle();
      const params = new URLSearchParams({
        lat: String(lat),
        lon: String(lng),
        format: 'jsonv2',
        addressdetails: '1',
        'accept-language': 'he,en',
      });
      const res = await fetch(`${NOMINATIM_BASE}/reverse?${params.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error('Reverse geocode failed');
      const data = await res.json();
      const formatted = formatDisplayAddress(data) || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      reverseCache.set(key, formatted);
      return formatted;
    } catch {
      return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    }
  }

  app.geocoder = {
    searchAddress,
    reverseGeocode,
    formatDisplayAddress,
    parseMapLink,
    parseCoordsQuery,
  };
})(window.RouteApp);
