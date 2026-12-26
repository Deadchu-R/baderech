/* Route Optimization Engine:
 * - Fetches real road travel-time & distance matrix from OSRM
 * - Computes exact optimal pickup order with fixed Start and End via Held-Karp DP (up to 13 stops)
 * - Uses Nearest-Neighbor + 2-opt local search for 14+ stops
 * - Falls back smoothly to Haversine road-factor estimation if OSRM is unreachable
 */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const OSRM_BASE = 'https://router.project-osrm.org';
  const MAX_EXACT_STOPS = 13;
  const EARTH_RADIUS_M = 6371000;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function haversineMeters(a, b) {
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function buildFallbackMatrix(points) {
    const n = points.length;
    const distances = Array.from({ length: n }, () => Array(n).fill(0));
    const durations = Array.from({ length: n }, () => Array(n).fill(0));

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        // Multiply straight-line distance by ~1.3 road factor, assume avg 50 km/h (13.9 m/s)
        const d = haversineMeters(points[i], points[j]) * 1.3;
        distances[i][j] = d;
        durations[i][j] = d / 13.889;
      }
    }
    return { distances, durations, source: 'estimate' };
  }

  function formatCoordsList(points) {
    return points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  }

  async function fetchOsrmMatrix(points) {
    const coords = formatCoordsList(points);
    const url = `${OSRM_BASE}/table/v1/driving/${coords}?annotations=duration,distance`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`OSRM table HTTP ${res.status}`);
      const data = await res.json();
      if (data.code !== 'Ok' || !data.durations || !data.distances) {
        throw new Error('OSRM table invalid response');
      }

      // Guard against null cells (unreachable pairs)
      const fallback = buildFallbackMatrix(points);
      const n = points.length;
      const durations = data.durations.map((row, i) =>
        row.map((v, j) => (v === null || v === undefined ? fallback.durations[i][j] : v))
      );
      const distances = data.distances.map((row, i) =>
        row.map((v, j) => (v === null || v === undefined ? fallback.distances[i][j] : v))
      );

      for (let i = 0; i < n; i++) {
        durations[i][i] = 0;
        distances[i][i] = 0;
      }

      return { distances, durations, source: 'osrm' };
    } catch {
      clearTimeout(timer);
      return buildFallbackMatrix(points);
    }
  }

  async function fetchOsrmRoute(orderedPoints) {
    const coords = formatCoordsList(orderedPoints);
    const url = `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`OSRM route HTTP ${res.status}`);
      const data = await res.json();
      if (data.code !== 'Ok' || !data.routes || !data.routes[0]) {
        throw new Error('OSRM route empty');
      }
      const r = data.routes[0];
      return {
        geometry: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
        totalDuration: r.duration,
        totalDistance: r.distance,
        legs: r.legs.map((leg) => ({
          duration: leg.duration,
          distance: leg.distance,
        })),
        source: 'osrm',
      };
    } catch {
      clearTimeout(timer);
      // Fallback straight segments
      const legs = [];
      let totalDuration = 0;
      let totalDistance = 0;
      for (let i = 0; i < orderedPoints.length - 1; i++) {
        const d = haversineMeters(orderedPoints[i], orderedPoints[i + 1]) * 1.3;
        const t = d / 13.889;
        legs.push({ duration: t, distance: d });
        totalDistance += d;
        totalDuration += t;
      }
      return {
        geometry: orderedPoints.map((p) => [p.lat, p.lng]),
        totalDuration,
        totalDistance,
        legs,
        source: 'estimate',
      };
    }
  }

  // Cost of visiting start (0) -> stops indices (1..k) -> end (k+1)
  function pathCost(costMatrix, stopIndices, endIndex) {
    let total = 0;
    let prev = 0;
    for (let i = 0; i < stopIndices.length; i++) {
      total += costMatrix[prev][stopIndices[i]];
      prev = stopIndices[i];
    }
    total += costMatrix[prev][endIndex];
    return total;
  }

  /**
   * Exact Held-Karp dynamic programming solver for Shortest Hamiltonian Path
   * with fixed start index = 0, fixed end index = k + 1, and intermediate stops 1..k.
   */
  function solveExactHeldKarp(costMatrix, k) {
    const endIndex = k + 1;
    const size = 1 << k;
    const INF = 1e18;

    const dp = new Float64Array(size * k);
    dp.fill(INF);
    const parent = new Int16Array(size * k);
    parent.fill(-1);

    for (let i = 0; i < k; i++) {
      dp[(1 << i) * k + i] = costMatrix[0][i + 1];
    }

    for (let mask = 1; mask < size; mask++) {
      for (let last = 0; last < k; last++) {
        if (!(mask & (1 << last))) continue;
        const curCost = dp[mask * k + last];
        if (curCost >= INF) continue;

        for (let next = 0; next < k; next++) {
          if (mask & (1 << next)) continue;
          const nextMask = mask | (1 << next);
          const candidate = curCost + costMatrix[last + 1][next + 1];
          const idx = nextMask * k + next;
          if (candidate < dp[idx]) {
            dp[idx] = candidate;
            parent[idx] = last;
          }
        }
      }
    }

    const fullMask = size - 1;
    let bestCost = INF;
    let bestLast = 0;
    for (let last = 0; last < k; last++) {
      const candidate = dp[fullMask * k + last] + costMatrix[last + 1][endIndex];
      if (candidate < bestCost) {
        bestCost = candidate;
        bestLast = last;
      }
    }

    // Reconstruct path (indices 1..k)
    const order = new Array(k);
    let mask = fullMask;
    let cur = bestLast;
    for (let pos = k - 1; pos >= 0; pos--) {
      order[pos] = cur + 1;
      const prev = parent[mask * k + cur];
      mask ^= 1 << cur;
      cur = prev;
    }

    return order;
  }

  /**
   * Heuristic solver for 14+ stops: Nearest Neighbor + 2-opt local search
   * with fixed start (0) and fixed end (k + 1).
   */
  function solveHeuristic2Opt(costMatrix, k) {
    const endIndex = k + 1;
    const unvisited = new Set();
    for (let i = 1; i <= k; i++) unvisited.add(i);

    const route = [];
    let current = 0;
    while (unvisited.size > 0) {
      let bestNode = -1;
      let bestCost = Infinity;
      for (const candidate of unvisited) {
        const c = costMatrix[current][candidate];
        if (c < bestCost) {
          bestCost = c;
          bestNode = candidate;
        }
      }
      route.push(bestNode);
      unvisited.delete(bestNode);
      current = bestNode;
    }

    // 2-opt improvement with fixed start & end
    let improved = true;
    let bestCost = pathCost(costMatrix, route, endIndex);
    while (improved) {
      improved = false;
      for (let i = 0; i < route.length - 1; i++) {
        for (let j = i + 1; j < route.length; j++) {
          const reversed = route.slice(0, i)
            .concat(route.slice(i, j + 1).reverse())
            .concat(route.slice(j + 1));
          const candidateCost = pathCost(costMatrix, reversed, endIndex);
          if (candidateCost + 1e-6 < bestCost) {
            bestCost = candidateCost;
            for (let m = 0; m < route.length; m++) route[m] = reversed[m];
            improved = true;
          }
        }
      }
    }

    return route;
  }

  function arraysEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  async function optimizeRoute({ start, stops, end, metric = 'duration' }) {
    if (!start || !end) {
      throw new Error('יש לבחור נקודת התחלה ונקודת סיום');
    }

    const cleanStops = Array.isArray(stops) ? stops.filter(Boolean) : [];
    const k = cleanStops.length;
    const allPoints = [start, ...cleanStops, end];

    // If 0 stops, just fetch the direct route
    if (k === 0) {
      const directRoute = await fetchOsrmRoute([start, end]);
      return {
        metric,
        algorithm: 'direct',
        matrixSource: directRoute.source,
        routeSource: directRoute.source,
        orderedPoints: [start, end],
        orderedStops: [],
        originalOrderChanged: false,
        route: directRoute,
        originalRoute: null,
        totalDuration: directRoute.totalDuration,
        totalDistance: directRoute.totalDistance,
        originalDuration: directRoute.totalDuration,
        originalDistance: directRoute.totalDistance,
        savedDuration: 0,
        savedDistance: 0,
        legs: directRoute.legs,
      };
    }

    const matrix = await fetchOsrmMatrix(allPoints);
    const costMatrix = metric === 'distance' ? matrix.distances : matrix.durations;

    const originalIndices = Array.from({ length: k }, (_, i) => i + 1);
    let optimalIndices;
    let algorithm;

    if (k === 1) {
      optimalIndices = [1];
      algorithm = 'single';
    } else if (k <= MAX_EXACT_STOPS) {
      optimalIndices = solveExactHeldKarp(costMatrix, k);
      algorithm = 'exact';
    } else {
      optimalIndices = solveHeuristic2Opt(costMatrix, k);
      algorithm = 'heuristic';
    }

    const originalCost = pathCost(costMatrix, originalIndices, k + 1);
    const optimalCost = pathCost(costMatrix, optimalIndices, k + 1);

    // Keep original order if identical cost (no pointless reordering)
    if (optimalCost >= originalCost - 1e-3) {
      optimalIndices = originalIndices;
    }

    const orderChanged = !arraysEqual(originalIndices, optimalIndices);
    const orderedStops = optimalIndices.map((idx) => cleanStops[idx - 1]);
    const orderedPoints = [start, ...orderedStops, end];

    const originalDuration = pathCost(matrix.durations, originalIndices, k + 1);
    const originalDistance = pathCost(matrix.distances, originalIndices, k + 1);
    const matrixOptimalDuration = pathCost(matrix.durations, optimalIndices, k + 1);
    const matrixOptimalDistance = pathCost(matrix.distances, optimalIndices, k + 1);

    // Fetch real road polyline for the winning order (and original order if different for comparison)
    const routePromises = [fetchOsrmRoute(orderedPoints)];
    if (orderChanged) {
      routePromises.push(fetchOsrmRoute(allPoints));
    }
    const [optimalRoute, originalRoute] = await Promise.all(routePromises);

    // Use route totals when available, compare consistently using matrix or route totals
    const totalDuration = optimalRoute.totalDuration;
    const totalDistance = optimalRoute.totalDistance;
    const refOriginalDuration = originalRoute ? originalRoute.totalDuration : originalDuration;
    const refOriginalDistance = originalRoute ? originalRoute.totalDistance : originalDistance;

    return {
      metric,
      algorithm,
      matrixSource: matrix.source,
      routeSource: optimalRoute.source,
      orderedPoints,
      orderedStops,
      originalOrderChanged: orderChanged,
      route: optimalRoute,
      originalRoute: originalRoute || null,
      totalDuration,
      totalDistance,
      originalDuration: orderChanged ? refOriginalDuration : totalDuration,
      originalDistance: orderChanged ? refOriginalDistance : totalDistance,
      savedDuration: orderChanged ? Math.max(0, refOriginalDuration - totalDuration) : 0,
      savedDistance: orderChanged ? Math.max(0, refOriginalDistance - totalDistance) : 0,
      matrixSavedDuration: Math.max(0, originalDuration - matrixOptimalDuration),
      matrixSavedDistance: Math.max(0, originalDistance - matrixOptimalDistance),
      legs: optimalRoute.legs,
    };
  }

  function formatDuration(seconds) {
    const mins = Math.max(0, Math.round(seconds / 60));
    if (mins < 60) return `${mins} דק'`;
    const hours = Math.floor(mins / 60);
    const rem = mins % 60;
    if (rem === 0) return `${hours} שע'`;
    return `${hours} שע' ${rem} דק'`;
  }

  function formatDistance(meters) {
    if (meters < 1000) return `${Math.round(meters)} מ'`;
    const km = meters / 1000;
    return `${km < 10 ? km.toFixed(1) : Math.round(km * 10) / 10} ק"מ`;
  }

  function computeEtas(departureTimeStr, legs) {
    if (!departureTimeStr || !/^\d{2}:\d{2}$/.test(departureTimeStr)) {
      return null;
    }
    const [hh, mm] = departureTimeStr.split(':').map(Number);
    const startMs = new Date().setHours(hh, mm, 0, 0);
    const etas = [formatClock(startMs)];
    let elapsedSec = 0;
    for (const leg of legs) {
      elapsedSec += leg.duration;
      etas.push(formatClock(startMs + elapsedSec * 1000));
    }
    return etas;
  }

  function formatClock(tsMs) {
    const d = new Date(tsMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  app.optimizer = {
    MAX_EXACT_STOPS,
    haversineMeters,
    solveExactHeldKarp,
    solveHeuristic2Opt,
    pathCost,
    optimizeRoute,
    formatDuration,
    formatDistance,
    computeEtas,
  };
})(window.RouteApp);
