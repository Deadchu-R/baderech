/* Built-in Turn-by-Turn Hebrew Navigation Engine for בדרך
 * - Uses Valhalla he-IL maneuvers + live GPS watchPosition
 * - Native Android TextToSpeech (via window.AndroidNative) with Web SpeechSynthesis fallback
 * - Keep-screen-awake (Android FLAG_KEEP_SCREEN_ON / Web WakeLock API)
 * - Auto arrival detection (~55m) and automatic off-route recalculation (~85m)
 */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const { optimizer } = app;

  const ARRIVAL_RADIUS_M = 55;
  const OFF_ROUTE_THRESHOLD_M = 85;
  const REROUTE_COOLDOWN_MS = 12000;
  const SPEAK_APPROACH_M = 280;
  const SPEAK_NOW_M = 65;

  let active = false;
  let watchId = null;
  let wakeLock = null;
  let voiceEnabled = true;
  let followGps = true;
  let currentPoints = []; // ordered points [start, ...stops, end]
  let legIndex = 0; // active leg (heading to currentPoints[legIndex + 1])
  let legData = null; // { points, maneuvers, duration, distance }
  let maneuverIdx = 0;
  let avoidTolls = false;
  let offRouteStrikes = 0;
  let lastRerouteTs = 0;
  let spokenApproaches = new Set();
  let spokenNows = new Set();
  let announcedArrival = false;
  let lastPosition = null;
  let callbacks = {};

  function speak(text) {
    if (!voiceEnabled || !text) return;
    try {
      if (window.AndroidNative && typeof window.AndroidNative.speakHebrew === 'function') {
        window.AndroidNative.speakHebrew(String(text));
        return;
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(String(text));
        utter.lang = 'he-IL';
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      }
    } catch {}
  }

  function setScreenAwake(keepAwake) {
    try {
      if (window.AndroidNative && typeof window.AndroidNative.setKeepScreenOn === 'function') {
        window.AndroidNative.setKeepScreenOn(!!keepAwake);
      }
    } catch {}

    if (keepAwake && 'wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then((lock) => {
        wakeLock = lock;
      }).catch(() => {});
    } else if (!keepAwake && wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  function formatTurnDistance(meters) {
    if (!Number.isFinite(meters) || meters < 0) return '';
    if (meters < 50) return `${Math.max(0, Math.round(meters / 5) * 5)} מ'`;
    if (meters < 1000) return `${Math.round(meters / 10) * 10} מ'`;
    const km = meters / 1000;
    return `${km < 10 ? km.toFixed(1) : Math.round(km)} ק"מ`;
  }

  /** Maps Valhalla maneuver type integer to a crisp directional SVG icon */
  function maneuverArrowSvg(type) {
    // Reference: Valhalla maneuver types
    // 1..3 start, 4..6 dest, 7..8 slight/sharp right? 9=slight right, 10=right, 11=sharp right, 12=uturn right
    // 13=uturn left, 14=sharp left, 15=left, 16=slight left, 26/27 roundabout
    const base = (d) =>
      `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

    if (type === 4 || type === 5 || type === 6) {
      return base('<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>');
    }
    if (type === 10 || type === 11 || type === 18 || type === 20) {
      // Turn right
      return base('<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>');
    }
    if (type === 15 || type === 14 || type === 19 || type === 21) {
      // Turn left
      return base('<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>');
    }
    if (type === 9) {
      // Slight right
      return base('<path d="M12 19V9l5-5"/><polyline points="11 4 17 4 17 10"/>');
    }
    if (type === 16) {
      // Slight left
      return base('<path d="M12 19V9L7 4"/><polyline points="13 4 7 4 7 10"/>');
    }
    if (type === 12 || type === 13) {
      // U-turn
      return base('<path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>');
    }
    if (type === 26 || type === 27) {
      // Roundabout
      return base('<circle cx="12" cy="12" r="4"/><path d="M12 16v6"/><path d="M12 8V3"/><polyline points="9 6 12 3 15 6"/>');
    }
    // Straight / default
    return base('<line x1="12" x2="12" y1="19" y2="5"/><polyline points="5 12 12 5 19 12"/>');
  }

  function closestPointOnLeg(pos, points) {
    if (!points || points.length === 0) return { idx: 0, dist: 0 };
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = optimizer.haversineMeters(pos, { lat: points[i][0], lng: points[i][1] });
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return { idx: bestIdx, dist: bestDist };
  }

  function remainingAlongLeg(points, startIdx, maneuvers) {
    let remMeters = 0;
    for (let i = startIdx; i < points.length - 1; i++) {
      remMeters += optimizer.haversineMeters(
        { lat: points[i][0], lng: points[i][1] },
        { lat: points[i + 1][0], lng: points[i + 1][1] }
      );
    }
    const avgSpeedMs = legData && legData.duration > 0 && legData.distance > 0
      ? Math.max(4, legData.distance / legData.duration)
      : 12;
    return {
      remMeters,
      remSeconds: remMeters / avgSpeedMs,
    };
  }

  async function loadLegRoute(fromLatLng, toPoint) {
    const startPt = { lat: fromLatLng.lat, lng: fromLatLng.lng, label: 'המיקום שלי' };
    const route = await optimizer.fetchValhallaRoute([startPt, toPoint], avoidTolls, true);
    if (!route || !route.legs || !route.legs[0]) {
      throw new Error('לא ניתן לחשב הנחיות פנייה כרגע');
    }
    legData = route.legs[0];
    maneuverIdx = 0;
    spokenApproaches = new Set();
    spokenNows = new Set();
    announcedArrival = false;
    offRouteStrikes = 0;

    if (callbacks.onLegLoaded) {
      callbacks.onLegLoaded(legData.points, toPoint, legIndex);
    }

    const firstManeuver = legData.maneuvers && legData.maneuvers[0];
    if (firstManeuver) {
      speak(`מתחילים ניווט אל ${toPoint.label || toPoint.address}. ${firstManeuver.instruction}`);
      pushHudUpdate(fromLatLng, firstManeuver, legData.distance, legData.duration, legData.distance);
    } else {
      pushHudUpdate(fromLatLng, { type: 0, instruction: `סע אל ${toPoint.label || toPoint.address}` }, legData.distance, legData.duration, legData.distance);
    }
  }

  function pushHudUpdate(pos, maneuver, distToTurn, remSeconds, remMeters) {
    if (!callbacks.onUpdate) return;
    const target = currentPoints[legIndex + 1];
    const isFinal = legIndex + 1 >= currentPoints.length - 1;
    const totalStops = Math.max(0, currentPoints.length - 2);
    const etaDate = new Date(Date.now() + Math.max(0, remSeconds) * 1000);
    const etaClock = `${String(etaDate.getHours()).padStart(2, '0')}:${String(etaDate.getMinutes()).padStart(2, '0')}`;

    callbacks.onUpdate({
      pos,
      maneuver: maneuver || { type: 0, instruction: 'המשך במסלול' },
      arrowSvg: maneuverArrowSvg(maneuver ? maneuver.type : 0),
      distToTurnText: formatTurnDistance(distToTurn),
      remTimeText: optimizer.formatDuration(remSeconds),
      remDistText: optimizer.formatDistance(remMeters),
      etaClock,
      target,
      isFinal,
      stopNumber: legIndex + 1,
      totalStops,
      arrived: announcedArrival,
      voiceEnabled,
      followGps,
    });
  }

  function handlePosition(pos) {
    if (!active || !legData) return;
    lastPosition = pos;

    const target = currentPoints[legIndex + 1];
    if (!target) return;

    const closest = closestPointOnLeg(pos, legData.points);
    const distToDest = optimizer.haversineMeters(pos, target);

    // Check arrival within 55m
    if (distToDest <= ARRIVAL_RADIUS_M && !announcedArrival) {
      announcedArrival = true;
      const isFinal = legIndex + 1 >= currentPoints.length - 1;
      speak(isFinal ? `הגעת ליעד הסופי, ${target.label || ''}` : `הגעת לאיסוף, ${target.label || ''}`);
      if (callbacks.onArrival) callbacks.onArrival(target, legIndex, isFinal);
    }

    // Advance maneuver index based on shape progress
    const maneuvers = legData.maneuvers || [];
    while (maneuverIdx < maneuvers.length - 1 && closest.idx >= maneuvers[maneuverIdx].endIdx) {
      maneuverIdx++;
    }

    const activeMan = maneuvers[maneuverIdx] || maneuvers[maneuvers.length - 1];
    const nextMan = maneuvers[maneuverIdx + 1] || activeMan;

    let distToTurn = distToDest;
    if (nextMan && nextMan.point) {
      distToTurn = optimizer.haversineMeters(pos, { lat: nextMan.point[0], lng: nextMan.point[1] });
    }

    // Voice prompts for upcoming turn
    if (!announcedArrival && nextMan && nextMan !== activeMan) {
      const mKey = `${legIndex}_${maneuverIdx + 1}`;
      if (distToTurn <= SPEAK_NOW_M && !spokenNows.has(mKey)) {
        spokenNows.add(mKey);
        speak(nextMan.instruction);
      } else if (distToTurn <= SPEAK_APPROACH_M && distToTurn > SPEAK_NOW_M && !spokenApproaches.has(mKey)) {
        spokenApproaches.add(mKey);
        speak(`בעוד ${formatTurnDistance(distToTurn)}, ${nextMan.instruction}`);
      }
    }

    // Off-route check & auto-recalculate
    if (!announcedArrival && closest.dist > OFF_ROUTE_THRESHOLD_M) {
      offRouteStrikes++;
      if (offRouteStrikes >= 2 && Date.now() - lastRerouteTs > REROUTE_COOLDOWN_MS) {
        lastRerouteTs = Date.now();
        offRouteStrikes = 0;
        speak('מחשב מסלול מחדש');
        loadLegRoute(pos, target).catch(() => {});
        return;
      }
    } else {
      offRouteStrikes = 0;
    }

    const { remMeters, remSeconds } = remainingAlongLeg(legData.points, closest.idx, maneuvers);
    const displayMan = announcedArrival
      ? { type: 4, instruction: `הגעת אל ${target.label || target.address}` }
      : (nextMan && distToTurn < 400 ? nextMan : activeMan);

    pushHudUpdate(pos, displayMan, distToTurn, remSeconds, remMeters);

    if (callbacks.onPosition) {
      callbacks.onPosition(pos, followGps);
    }
  }

  async function start({ orderedPoints, startLegIndex = 0, avoidTolls: noTolls = false, cbs = {} }) {
    if (!orderedPoints || orderedPoints.length < 2) {
      throw new Error('אין מסלול פעיל לניווט');
    }
    stop();

    currentPoints = orderedPoints.slice();
    legIndex = Math.max(0, Math.min(orderedPoints.length - 2, startLegIndex));
    avoidTolls = !!noTolls;
    callbacks = cbs;
    active = true;
    followGps = true;
    setScreenAwake(true);

    // Try real GPS first, fall back to leg start point if unavailable so UI still starts immediately
    const initialPos = await new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve({ lat: currentPoints[legIndex].lat, lng: currentPoints[legIndex].lng, heading: null, speed: null });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, heading: p.coords.heading, speed: p.coords.speed }),
        () => resolve({ lat: currentPoints[legIndex].lat, lng: currentPoints[legIndex].lng, heading: null, speed: null }),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    });

    lastPosition = initialPos;
    await loadLegRoute(initialPos, currentPoints[legIndex + 1]);

    if (callbacks.onPosition) {
      callbacks.onPosition(initialPos, true);
    }

    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (p) => {
          handlePosition({
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            heading: p.coords.heading,
            speed: p.coords.speed,
          });
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
      );
    }
  }

  async function advanceToNextLeg() {
    if (!active) return false;
    if (legIndex + 1 >= currentPoints.length - 1) {
      stop();
      return false;
    }
    legIndex++;
    const origin = lastPosition || { lat: currentPoints[legIndex].lat, lng: currentPoints[legIndex].lng };
    await loadLegRoute(origin, currentPoints[legIndex + 1]);
    return true;
  }

  function toggleVoice() {
    voiceEnabled = !voiceEnabled;
    if (!voiceEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    return voiceEnabled;
  }

  function setFollowGps(val) {
    followGps = !!val;
    if (followGps && lastPosition && callbacks.onPosition) {
      callbacks.onPosition(lastPosition, true);
    }
  }

  function stop() {
    active = false;
    if (watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    setScreenAwake(false);
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}
    if (callbacks.onStop) callbacks.onStop();
  }

  function isActive() {
    return active;
  }

  app.navigator = {
    start,
    stop,
    advanceToNextLeg,
    toggleVoice,
    setFollowGps,
    isActive,
    maneuverArrowSvg,
    formatTurnDistance,
    // Exposes position injection for unit/browser testing
    injectPosition: (pos) => handlePosition(pos),
  };
})(window.RouteApp);
