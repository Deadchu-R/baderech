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

    const cacheKey = trimmed.toLowerCase();
    if (searchCache.has(cacheKey)) {
      return searchCache.get(cacheKey);
    }

    await throttle();

    // Bias search to Israel while still allowing global queries
    const params = new URLSearchParams({
      q: trimmed,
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
  };
})(window.RouteApp);
