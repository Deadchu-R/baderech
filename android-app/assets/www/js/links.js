/* Deep links for Google Maps, Waze, and WhatsApp sharing */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const MAX_GMAPS_WAYPOINTS = 9;

  function buildGoogleMapsUrl(orderedPoints) {
    if (!orderedPoints || orderedPoints.length < 2) return '';
    const origin = orderedPoints[0];
    const dest = orderedPoints[orderedPoints.length - 1];
    const waypoints = orderedPoints.slice(1, -1);

    const params = new URLSearchParams({
      api: '1',
      origin: `${origin.lat},${origin.lng}`,
      destination: `${dest.lat},${dest.lng}`,
      travelmode: 'driving',
    });

    if (waypoints.length > 0) {
      // Google Maps web URL cleanly supports up to 9 waypoints
      const capped = waypoints.slice(0, MAX_GMAPS_WAYPOINTS);
      params.set(
        'waypoints',
        capped.map((p) => `${p.lat},${p.lng}`).join('|')
      );
    }

    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  function buildGoogleMapsChunks(orderedPoints) {
    if (!orderedPoints || orderedPoints.length < 2) return [];
    const waypointsCount = orderedPoints.length - 2;
    if (waypointsCount <= MAX_GMAPS_WAYPOINTS) {
      return [
        {
          label: 'פתח מסלול ב-Google Maps',
          url: buildGoogleMapsUrl(orderedPoints),
        },
      ];
    }

    // Split into overlapping legs of max 10 stops (origin + 9 waypoints + next origin)
    const chunks = [];
    const step = MAX_GMAPS_WAYPOINTS + 1;
    for (let i = 0; i < orderedPoints.length - 1; i += step) {
      const slice = orderedPoints.slice(i, Math.min(orderedPoints.length, i + step + 1));
      if (slice.length < 2) break;
      chunks.push({
        label: `חלק ${chunks.length + 1} (${slice.length} נקודות)`,
        url: buildGoogleMapsUrl(slice),
      });
    }
    return chunks;
  }

  function buildWazeUrl(point) {
    if (!point) return '';
    return `https://waze.com/ul?ll=${point.lat},${point.lng}&navigate=yes`;
  }

  function computeFuelEstimate(distanceMeters, settings, passengerCount) {
    if (!settings || !settings.fuelCalcEnabled) return null;
    const kmPerLiter = Math.max(2, Math.min(50, Number(settings.fuelKmPerLiter) || 12));
    const pricePerLiter = Math.max(0.5, Math.min(30, Number(settings.fuelPricePerLiter) || 7.2));
    const km = Math.max(0, (Number(distanceMeters) || 0) / 1000);
    const liters = km / kmPerLiter;
    const totalCost = liters * pricePerLiter;
    const passengers = Math.max(0, Number(passengerCount) || 0);
    const splitCount = Math.max(1, passengers + (settings.fuelIncludeDriver !== false ? 1 : 0));
    const perPerson = totalCost / splitCount;
    return {
      liters,
      totalCost,
      splitCount,
      perPerson,
      kmPerLiter,
      pricePerLiter,
    };
  }

  function buildShareText(result, etas, fuelSettings = null) {
    const { orderedPoints, totalDuration, totalDistance, savedDuration, savedDistance, originalOrderChanged } = result;
    const fmtDur = app.optimizer.formatDuration;
    const fmtDist = app.optimizer.formatDistance;

    const lines = [];
    lines.push('*בדרך — מסלול איסוף אופטימלי*');
    lines.push(`זמן משוער: ${fmtDur(totalDuration)} | מרחק: ${fmtDist(totalDistance)}`);

    const fuel = computeFuelEstimate(totalDistance, fuelSettings, Math.max(0, orderedPoints.length - 2));
    if (fuel) {
      lines.push(`דלק משוער: ${fuel.liters.toFixed(1)} ליטר · ${Math.round(fuel.totalCost)} ₪ (${Math.round(fuel.perPerson)} ₪ לאדם × ${fuel.splitCount})`);
    }

    if (originalOrderChanged && (savedDuration >= 30 || savedDistance >= 200)) {
      lines.push(`חיסכון לעומת הסדר המקורי: ${fmtDur(savedDuration)} (${fmtDist(savedDistance)})`);
    }

    lines.push('');
    lines.push('*סדר עצירות:*');

    orderedPoints.forEach((p, idx) => {
      const etaPrefix = etas && etas[idx] ? `${etas[idx]} · ` : '';
      const name = p.label || p.name || '';
      const addr = p.address || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;
      const title = name && name !== addr ? `${name} (${addr})` : addr;

      if (idx === 0) {
        lines.push(`${etaPrefix}יציאה: ${title}`);
      } else if (idx === orderedPoints.length - 1) {
        lines.push(`${etaPrefix}יעד: ${title}`);
      } else {
        lines.push(`${idx}. ${etaPrefix}${title}`);
      }
    });

    const gmapsUrl = buildGoogleMapsUrl(orderedPoints);
    if (gmapsUrl) {
      lines.push('');
      lines.push(`פתיחה ב-Google Maps:\n${gmapsUrl}`);
    }

    return lines.join('\n');
  }

  function buildWhatsAppUrl(text) {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  app.links = {
    MAX_GMAPS_WAYPOINTS,
    computeFuelEstimate,
    buildGoogleMapsUrl,
    buildGoogleMapsChunks,
    buildWazeUrl,
    buildShareText,
    buildWhatsAppUrl,
  };
})(window.RouteApp);
