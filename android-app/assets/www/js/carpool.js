/* Multi-Driver Carpool Assignment & Optimization Engine for בדרך
 * Given:
 *  - drivers: [{ id, name, start: {lat,lng,address}, seats (available passenger seats >= 1), color }]
 *  - passengers: [{ id, name, location: {lat,lng,address}, color, photo }]
 *  - destination: { lat, lng, address, label }
 *  - options: { avoidTolls, departureTime, tomtomApiKey, tomtomProxyUrl, arrivalTime }
 *
 * Algorithm:
 *  1. Fetch unified (D + P + 1) x (D + P + 1) real driving/traffic matrix (TomTom -> Valhalla -> OSRM -> Haversine)
 *  2. Greedy min-marginal-detour insertion respecting each car's seat capacity
 *  3. Inter-car local search: relocate & pairwise passenger swap to reduce total driving time
 *  4. Exact Held-Karp optimization per assigned car (fixed driver start -> passengers -> shared destination)
 *  5. Fetch real route polylines & legs per car (plus recommended driver departure times if arrivalTime set)
 */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const { optimizer } = app;

  const CAR_COLORS = [
    '#1d4ed8', '#0f766e', '#7c3aed', '#b45309',
    '#be123c', '#0369a1', '#15803d', '#4338ca',
  ];

  function carTotalCost(matrix, driverIdx, stopIdxs, destIdx) {
    if (stopIdxs.length === 0) return matrix[driverIdx][destIdx];
    let total = 0;
    let prev = driverIdx;
    for (let i = 0; i < stopIdxs.length; i++) {
      total += matrix[prev][stopIdxs[i]];
      prev = stopIdxs[i];
    }
    total += matrix[prev][destIdx];
    return total;
  }

  function bestInsertionForCar(matrix, driverIdx, stopIdxs, passengerIdx, destIdx) {
    const baseCost = carTotalCost(matrix, driverIdx, stopIdxs, destIdx);
    let bestDelta = Infinity;
    let bestPos = stopIdxs.length;
    for (let pos = 0; pos <= stopIdxs.length; pos++) {
      const candidate = stopIdxs.slice(0, pos).concat([passengerIdx], stopIdxs.slice(pos));
      const delta = carTotalCost(matrix, driverIdx, candidate, destIdx) - baseCost;
      if (delta < bestDelta) {
        bestDelta = delta;
        bestPos = pos;
      }
    }
    return { delta: bestDelta, pos: bestPos };
  }

  function optimizeSingleCarOrder(matrix, driverIdx, stopIdxs, destIdx) {
    if (stopIdxs.length <= 1) return stopIdxs.slice();
    // Build sub-matrix with driver=0, stops=1..k, dest=k+1
    const k = stopIdxs.length;
    const nodes = [driverIdx, ...stopIdxs, destIdx];
    const sub = Array.from({ length: k + 2 }, (_, i) =>
      Array.from({ length: k + 2 }, (_, j) => matrix[nodes[i]][nodes[j]])
    );
    const localOrder = k <= optimizer.MAX_EXACT_STOPS
      ? optimizer.solveExactHeldKarp(sub, k)
      : optimizer.solveHeuristic2Opt(sub, k);
    return localOrder.map((idx) => stopIdxs[idx - 1]);
  }

  async function fetchFullMatrix(allPoints, { tomtomApiKey, tomtomProxyUrl, avoidTolls, departureTime }) {
    const cleanKey = String(tomtomApiKey || '').trim();
    const cleanProxy = optimizer.normalizeProxyUrl ? optimizer.normalizeProxyUrl(tomtomProxyUrl) : '';
    const hasTomTom = !!(cleanProxy || cleanKey);

    if (hasTomTom) {
      // TomTom Matrix v2
      try {
        const url = cleanProxy
          ? `${cleanProxy}/matrix`
          : `https://api.tomtom.com/routing/matrix/2?key=${encodeURIComponent(cleanKey)}`;
        const body = {
          origins: allPoints.map((p) => ({ point: { latitude: p.lat, longitude: p.lng } })),
          destinations: allPoints.map((p) => ({ point: { latitude: p.lat, longitude: p.lng } })),
          options: {
            departAt: 'now',
            traffic: 'live',
            travelMode: 'car',
            routeType: 'fastest',
            ...(avoidTolls ? { avoid: ['tollRoads'] } : {}),
          },
        };
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.data) && json.data.length > 0) {
            const n = allPoints.length;
            const durations = Array.from({ length: n }, () => Array(n).fill(0));
            const distances = Array.from({ length: n }, () => Array(n).fill(0));
            for (const cell of json.data) {
              const i = cell.originIndex;
              const j = cell.destinationIndex;
              if (i === j || !cell.routeSummary) continue;
              durations[i][j] = cell.routeSummary.travelTimeInSeconds || 0;
              distances[i][j] = cell.routeSummary.lengthInMeters || 0;
            }
            return { durations, distances, source: 'tomtom' };
          }
        }
      } catch {}
    }

    // Valhalla free matrix (supports avoidTolls!)
    try {
      const locations = allPoints.map((p) => ({ lat: p.lat, lon: p.lng }));
      const res = await fetch('https://valhalla1.openstreetmap.de/sources_to_targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sources: locations,
          targets: locations,
          costing: 'auto',
          costing_options: { auto: { use_tolls: avoidTolls ? 0 : 1 } },
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const rows = json.sources_to_targets;
        if (Array.isArray(rows) && rows.length === allPoints.length) {
          const n = allPoints.length;
          const durations = rows.map((row, i) =>
            row.map((cell, j) => (i === j ? 0 : (cell && typeof cell.time === 'number' ? cell.time : 0)))
          );
          const distances = rows.map((row, i) =>
            row.map((cell, j) => (i === j ? 0 : (cell && typeof cell.distance === 'number' ? cell.distance * 1000 : 0)))
          );
          // Fill any missing cells with Haversine fallback
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
              if (i !== j && durations[i][j] <= 0) {
                const d = optimizer.haversineMeters(allPoints[i], allPoints[j]) * 1.3;
                distances[i][j] = d;
                durations[i][j] = d / 13.889;
              }
            }
          }
          return { durations, distances, source: 'valhalla' };
        }
      }
    } catch {}

    // Haversine fallback
    const n = allPoints.length;
    const distances = Array.from({ length: n }, () => Array(n).fill(0));
    const durations = Array.from({ length: n }, () => Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = optimizer.haversineMeters(allPoints[i], allPoints[j]) * 1.3;
        distances[i][j] = d;
        durations[i][j] = d / 13.889;
      }
    }
    return { durations, distances, source: 'estimate' };
  }

  function subtractMinutesClock(arrivalTimeStr, totalSeconds) {
    if (!arrivalTimeStr || !/^\d{2}:\d{2}$/.test(arrivalTimeStr)) return '';
    const [hh, mm] = arrivalTimeStr.split(':').map(Number);
    const targetMs = new Date().setHours(hh, mm, 0, 0);
    const departMs = targetMs - totalSeconds * 1000;
    const d = new Date(departMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /**
   * Solves multi-driver carpool assignment + per-car optimal pickup order.
   */
  async function solveCarpool({
    drivers,
    passengers,
    destination,
    arrivalTime = '',
    avoidTolls = false,
    tomtomApiKey = '',
    tomtomProxyUrl = '',
    metric = 'duration',
  }) {
    if (!destination) throw new Error('יש לבחור יעד משותף');
    if (!drivers || drivers.length === 0) throw new Error('יש להגדיר לפחות נהג אחד (מסיע)');

    const dCount = drivers.length;
    const pCount = passengers.length;
    const destIdx = dCount + pCount;

    const allPoints = [
      ...drivers.map((d) => d.location),
      ...passengers.map((p) => p.location),
      destination,
    ];

    const matrixData = await fetchFullMatrix(allPoints, {
      tomtomApiKey,
      tomtomProxyUrl,
      avoidTolls,
      departureTime: arrivalTime,
    });
    const costMatrix = metric === 'distance' ? matrixData.distances : matrixData.durations;

    // 1. Greedy minimum-marginal-detour assignment respecting each car's seat capacity
    const assignments = drivers.map(() => []); // holds passenger matrix indices [dCount..dCount+pCount-1]
    const unassigned = [];
    const remainingPassengers = passengers.map((_, idx) => dCount + idx);

    while (remainingPassengers.length > 0) {
      let bestChoice = null;
      let bestScore = Infinity;

      for (let rIdx = 0; rIdx < remainingPassengers.length; rIdx++) {
        const pIdx = remainingPassengers[rIdx];
        for (let c = 0; c < dCount; c++) {
          const cap = Math.max(0, Number(drivers[c].seats) || 0);
          if (assignments[c].length >= cap) continue;
          const ins = bestInsertionForCar(costMatrix, c, assignments[c], pIdx, destIdx);
          // Slight tie-breaker favoring cars with more remaining room / shorter total trip
          const score = ins.delta + assignments[c].length * 15;
          if (score < bestScore) {
            bestScore = score;
            bestChoice = { rIdx, pIdx, carIdx: c, pos: ins.pos };
          }
        }
      }

      if (!bestChoice) {
        // Out of seats across all cars
        for (const pIdx of remainingPassengers) {
          unassigned.push(passengers[pIdx - dCount]);
        }
        break;
      }

      assignments[bestChoice.carIdx].splice(bestChoice.pos, 0, bestChoice.pIdx);
      remainingPassengers.splice(bestChoice.rIdx, 1);
    }

    // 2. Inter-car local search (relocate & pairwise swap) to minimize total cost
    const totalSystemCost = () =>
      assignments.reduce((sum, stops, c) => sum + carTotalCost(costMatrix, c, stops, destIdx), 0);

    let improved = true;
    let passes = 0;
    while (improved && passes < 8) {
      improved = false;
      passes++;

      // Try relocating a passenger from car a -> car b
      for (let a = 0; a < dCount; a++) {
        for (let i = 0; i < assignments[a].length; i++) {
          const pIdx = assignments[a][i];
          const baseA = carTotalCost(costMatrix, a, assignments[a], destIdx);
          const withoutA = assignments[a].slice(0, i).concat(assignments[a].slice(i + 1));
          const costWithoutA = carTotalCost(costMatrix, a, withoutA, destIdx);

          for (let b = 0; b < dCount; b++) {
            if (a === b) continue;
            if (assignments[b].length >= (Math.max(0, Number(drivers[b].seats) || 0))) continue;
            const baseB = carTotalCost(costMatrix, b, assignments[b], destIdx);
            const ins = bestInsertionForCar(costMatrix, b, assignments[b], pIdx, destIdx);
            const nextTotal = costWithoutA + baseB + ins.delta;
            if (nextTotal + 10 < baseA + baseB) {
              assignments[a] = withoutA;
              assignments[b].splice(ins.pos, 0, pIdx);
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
        if (improved) break;
      }

      if (improved) continue;

      // Try swapping passenger between car a and car b
      for (let a = 0; a < dCount; a++) {
        for (let b = a + 1; b < dCount; b++) {
          for (let i = 0; i < assignments[a].length; i++) {
            for (let j = 0; j < assignments[b].length; j++) {
              const cur = carTotalCost(costMatrix, a, assignments[a], destIdx)
                + carTotalCost(costMatrix, b, assignments[b], destIdx);
              const nextA = assignments[a].slice();
              const nextB = assignments[b].slice();
              const tmp = nextA[i];
              nextA[i] = nextB[j];
              nextB[j] = tmp;
              const optA = optimizeSingleCarOrder(costMatrix, a, nextA, destIdx);
              const optB = optimizeSingleCarOrder(costMatrix, b, nextB, destIdx);
              const cand = carTotalCost(costMatrix, a, optA, destIdx)
                + carTotalCost(costMatrix, b, optB, destIdx);
              if (cand + 10 < cur) {
                assignments[a] = optA;
                assignments[b] = optB;
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
          if (improved) break;
        }
        if (improved) break;
      }
    }

    // 3. Run exact Held-Karp per car and fetch real road route geometry
    const carPromises = drivers.map(async (driver, c) => {
      const optimizedStopIdxs = optimizeSingleCarOrder(costMatrix, c, assignments[c], destIdx);
      const assignedPassengers = optimizedStopIdxs.map((idx) => passengers[idx - dCount]);

      const startPt = {
        label: driver.name,
        address: driver.location.address,
        lat: driver.location.lat,
        lng: driver.location.lng,
        photo: driver.photo || '',
        color: CAR_COLORS[c % CAR_COLORS.length],
      };
      const endPt = {
        label: destination.label || destination.address,
        address: destination.address,
        lat: destination.lat,
        lng: destination.lng,
        photo: destination.photo || '',
      };
      const stopPts = assignedPassengers.map((p) => ({
        label: p.name,
        address: p.location.address,
        lat: p.location.lat,
        lng: p.location.lng,
        photo: p.photo || '',
        color: CAR_COLORS[c % CAR_COLORS.length],
      }));

      const routeResult = await optimizer.optimizeRoute({
        start: startPt,
        stops: stopPts,
        end: endPt,
        metric,
        avoidTolls,
        tomtomApiKey,
        tomtomProxyUrl,
        departureTime: '',
      });

      const departClock = subtractMinutesClock(arrivalTime, routeResult.totalDuration);
      const etas = departClock ? optimizer.computeEtas(departClock, routeResult.legs) : null;

      return {
        driver,
        color: CAR_COLORS[c % CAR_COLORS.length],
        seats: Math.max(0, Number(driver.seats) || 0),
        passengers: routeResult.orderedStops,
        orderedPoints: routeResult.orderedPoints,
        route: routeResult.route,
        legs: routeResult.legs,
        totalDuration: routeResult.totalDuration,
        totalDistance: routeResult.totalDistance,
        totalTrafficDelay: routeResult.totalTrafficDelay || 0,
        hasToll: !!routeResult.hasToll,
        departClock,
        etas,
        routeSource: routeResult.routeSource,
      };
    });

    const cars = await Promise.all(carPromises);
    const totalDuration = cars.reduce((sum, car) => sum + car.totalDuration, 0);
    const totalDistance = cars.reduce((sum, car) => sum + car.totalDistance, 0);
    const totalSeats = drivers.reduce((sum, d) => sum + Math.max(0, Number(d.seats) || 0), 0);

    return {
      destination,
      arrivalTime,
      metric,
      avoidTolls,
      matrixSource: matrixData.source,
      cars,
      unassigned,
      totalDuration,
      totalDistance,
      totalSeats,
      totalCost: totalSystemCost(),
    };
  }

  function buildCarpoolShareText(carpoolRes, fuelSettings = null) {
    const fmtDur = optimizer.formatDuration;
    const fmtDist = optimizer.formatDistance;
    const lines = [];
    lines.push(`*בדרך — שיבוץ נסיעה משותפת*`);
    lines.push(`יעד: ${carpoolRes.destination.label || carpoolRes.destination.address}`);
    if (carpoolRes.arrivalTime) lines.push(`שעת הגעה מבוקשת: ${carpoolRes.arrivalTime}`);
    lines.push('');

    carpoolRes.cars.forEach((car, idx) => {
      const depart = car.departClock ? ` (יציאה מומלצת: ${car.departClock})` : '';
      lines.push(`*רכב ${idx + 1}: ${car.driver.name}*${depart}`);
      lines.push(`זמן: ${fmtDur(car.totalDuration)} · מרחק: ${fmtDist(car.totalDistance)}`);
      const fuel = app.links.computeFuelEstimate(car.totalDistance, fuelSettings, car.passengers.length);
      if (fuel) {
        lines.push(`דלק משוער: ${fuel.liters.toFixed(1)} ליטר · ${Math.round(fuel.totalCost)} ₪ (~${Math.round(fuel.perPerson)} ₪ לאדם)`);
      }
      if (car.passengers.length === 0) {
        lines.push('ללא נוסעים נוספים (נסיעה ישירה)');
      } else {
        car.passengers.forEach((p, pIdx) => {
          const eta = car.etas && car.etas[pIdx + 1] ? ` [${car.etas[pIdx + 1]}]` : '';
          lines.push(`${pIdx + 1}. אוסף את ${p.label}${eta}`);
        });
      }
      const gUrl = app.links.buildGoogleMapsUrl(car.orderedPoints);
      if (gUrl) lines.push(`Google Maps: ${gUrl}`);
      lines.push('');
    });

    if (carpoolRes.unassigned.length > 0) {
      lines.push(`*לא שובצו (חסרים מקומות):* ${carpoolRes.unassigned.map((u) => u.name).join(', ')}`);
    }
    return lines.join('\n').trim();
  }

  app.carpool = {
    CAR_COLORS,
    solveCarpool,
    buildCarpoolShareText,
  };
})(window.RouteApp);
