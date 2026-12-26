/* Interactive Leaflet Map Module */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const DEFAULT_CENTER = [32.0853, 34.7818]; // Tel Aviv
  const DEFAULT_ZOOM = 11;

  const TILE_LAYERS = {
    osm: {
      name: 'רגיל',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      },
      dark: false,
    },
    streets: {
      name: 'נקי',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      options: {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      },
      dark: false,
    },
    dark: {
      name: 'כהה',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      },
      dark: true,
    },
    satellite: {
      name: 'לוויין',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      },
      dark: false,
    },
  };

  let map = null;
  let currentTileLayer = null;
  let trafficOverlayLayer = null;
  let markersLayer = null;
  let routeLayer = null;
  let originalRouteLayer = null;
  let navLegLayer = null;
  let liveCarsLayer = null;
  let gpsMarker = null;
  let tempPopup = null;
  let onMapPickCallback = null;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeColor(color) {
    const val = String(color || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(val) ? val : '';
  }

  function init(containerId, { layer = 'osm', onMapClick }) {
    map = L.map(containerId, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
    });

    L.control.zoom({ position: 'topleft' }).addTo(map);

    markersLayer = L.layerGroup().addTo(map);
    originalRouteLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    navLegLayer = L.layerGroup().addTo(map);
    liveCarsLayer = L.layerGroup().addTo(map);

    setLayer(layer);

    map.on('click', (e) => {
      if (onMapPickCallback) {
        const cb = onMapPickCallback;
        onMapPickCallback = null;
        setPickCursor(false);
        cb(e.latlng.lat, e.latlng.lng);
        return;
      }
      if (onMapClick) {
        onMapClick(e.latlng.lat, e.latlng.lng);
      }
    });

    return map;
  }

  function setLayer(key) {
    const cfg = TILE_LAYERS[key] || TILE_LAYERS.osm;
    if (currentTileLayer) {
      map.removeLayer(currentTileLayer);
    }
    currentTileLayer = L.tileLayer(cfg.url, cfg.options).addTo(map);
    const pane = map.getPane('tilePane');
    if (pane) {
      pane.classList.toggle('tiles-dark', !!cfg.dark);
    }
  }

  function setTrafficOverlay(enabled, apiKey, proxyUrl = '') {
    if (!map) return;
    if (trafficOverlayLayer) {
      map.removeLayer(trafficOverlayLayer);
      trafficOverlayLayer = null;
    }
    const cleanProxy = String(proxyUrl || '').trim().replace(/\/+$/, '');
    const cleanKey = String(apiKey || '').trim();
    if (!enabled || (!cleanProxy && !cleanKey)) return;
    const tileUrl = cleanProxy
      ? `${cleanProxy}/traffic-tile/{z}/{x}/{y}.png`
      : `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png?key=${encodeURIComponent(cleanKey)}`;
    trafficOverlayLayer = L.tileLayer(tileUrl, {
      maxZoom: 20,
      opacity: 0.72,
      attribution: '&copy; TomTom Traffic',
    }).addTo(map);
  }

  function setPickCursor(active) {
    if (!map) return;
    const container = map.getContainer();
    container.classList.toggle('pick-mode-cursor', !!active);
  }

  function enterPickMode(callback) {
    onMapPickCallback = callback;
    setPickCursor(true);
  }

  function cancelPickMode() {
    onMapPickCallback = null;
    setPickCursor(false);
  }

  function createMarkerIcon({ text, variant, emoji, color, photo }) {
    const cleanColor = safeColor(color);
    const safePhoto = app.storage.isSafePhotoDataUrl(photo) ? photo : '';

    if (safePhoto) {
      const accentColor = variant === 'start' ? '#16a34a' : variant === 'end' ? '#dc2626' : cleanColor;
      const ringStyle = accentColor ? `style="border-color:${accentColor};"` : '';
      const badgeStyle = accentColor ? `style="background:${accentColor};"` : '';
      return L.divIcon({
        className: 'custom-pin-wrapper',
        html: `<div class="map-photo-pin" ${ringStyle}><img src="${safePhoto}" alt="" /><span class="map-photo-pin__num" ${badgeStyle}>${escapeHtml(text)}</span></div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
        popupAnchor: [0, -20],
      });
    }

    const inner = emoji ? escapeHtml(emoji) : escapeHtml(text);
    const customStyle = cleanColor && variant === 'stop' ? `style="background:${cleanColor};"` : '';
    return L.divIcon({
      className: 'custom-pin-wrapper',
      html: `<div class="map-pin map-pin--${variant}" ${customStyle}><span>${inner}</span></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
      popupAnchor: [0, -34],
    });
  }

  function getViewportPadding() {
    if (window.innerWidth <= 860) {
      return {
        paddingTopLeft: [44, 64],
        paddingBottomRight: [44, Math.round(window.innerHeight * 0.48)],
      };
    }
    // Leave room for floating right-side panel (392px + margins)
    return {
      paddingTopLeft: [64, 56],
      paddingBottomRight: [430, 56],
    };
  }

  function buildPointPopupHtml(point, roleLabel, eta) {
    const name = point.label || point.name || roleLabel;
    const addr = point.address || `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
    const wazeUrl = app.links.buildWazeUrl(point);
    const etaHtml = eta ? `<div class="popup-eta">שעת הגעה משוערת: <strong>${escapeHtml(eta)}</strong></div>` : '';
    const noteHtml = point.note ? `<div class="popup-note">${escapeHtml(point.note)}</div>` : '';

    return `
      <div class="map-popup" dir="rtl">
        <div class="popup-role">${escapeHtml(roleLabel)}</div>
        <div class="popup-title">${escapeHtml(name)}</div>
        <div class="popup-addr">${escapeHtml(addr)}</div>
        ${etaHtml}
        ${noteHtml}
        <div class="popup-actions">
          <a class="popup-btn popup-btn--waze" href="${escapeHtml(wazeUrl)}" target="_blank" rel="noopener noreferrer">ניווט ב-Waze</a>
        </div>
      </div>
    `;
  }

  function renderPoints({ start, stops, end, etas = null, fit = false }) {
    if (!map) return;
    markersLayer.clearLayers();
    const boundsPoints = [];

    if (start) {
      const m = L.marker([start.lat, start.lng], {
        icon: createMarkerIcon({ text: 'ה', variant: 'start', photo: start.photo }),
        zIndexOffset: 500,
      }).bindPopup(buildPointPopupHtml(start, 'נקודת התחלה', etas ? etas[0] : null));
      m.bindTooltip(start.label || start.name || 'התחלה', { direction: 'top', offset: [0, -32] });
      markersLayer.addLayer(m);
      boundsPoints.push([start.lat, start.lng]);
    }

    (stops || []).forEach((stop, i) => {
      if (!stop) return;
      const num = i + 1;
      const m = L.marker([stop.lat, stop.lng], {
        icon: createMarkerIcon({ text: String(num), variant: 'stop', color: stop.color, photo: stop.photo }),
        zIndexOffset: 400 + num,
      }).bindPopup(buildPointPopupHtml(stop, `עצירה ${num} — איסוף`, etas ? etas[num] : null));
      const tip = stop.label || stop.name ? `${num}. ${stop.label || stop.name}` : `עצירה ${num}`;
      m.bindTooltip(tip, { direction: 'top', offset: [0, -32] });
      markersLayer.addLayer(m);
      boundsPoints.push([stop.lat, stop.lng]);
    });

    if (end) {
      const endEta = etas && etas.length > (stops ? stops.length + 1 : 1) ? etas[etas.length - 1] : null;
      const m = L.marker([end.lat, end.lng], {
        icon: createMarkerIcon({ text: 'ס', variant: 'end', photo: end.photo }),
        zIndexOffset: 500,
      }).bindPopup(buildPointPopupHtml(end, 'נקודת סיום', endEta));
      m.bindTooltip(end.label || end.name || 'סיום', { direction: 'top', offset: [0, -32] });
      markersLayer.addLayer(m);
      boundsPoints.push([end.lat, end.lng]);
    }

    if (fit && boundsPoints.length > 0) {
      if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 14, { animate: true });
      } else {
        map.fitBounds(L.latLngBounds(boundsPoints), { ...getViewportPadding(), maxZoom: 15 });
      }
    }
  }

  function renderRoutes({ optimalGeometry, originalGeometry, showOriginal }) {
    if (!map) return;
    routeLayer.clearLayers();
    originalRouteLayer.clearLayers();

    if (showOriginal && originalGeometry && originalGeometry.length > 1) {
      const origLine = L.polyline(originalGeometry, {
        color: '#64748b',
        weight: 4,
        opacity: 0.65,
        dashArray: '9, 9',
        lineCap: 'round',
      });
      origLine.bindTooltip('הסדר המקורי (לפני אופטימיזציה)', { sticky: true });
      originalRouteLayer.addLayer(origLine);
    }

    if (optimalGeometry && optimalGeometry.length > 1) {
      // Soft halo under the route for Google-Maps-like crispness
      const halo = L.polyline(optimalGeometry, {
        color: '#0f172a',
        weight: 8.5,
        opacity: 0.22,
        lineJoin: 'round',
        lineCap: 'round',
      });
      const line = L.polyline(optimalGeometry, {
        color: '#1d4ed8',
        weight: 5,
        opacity: 0.96,
        lineJoin: 'round',
        lineCap: 'round',
      });
      routeLayer.addLayer(halo);
      routeLayer.addLayer(line);

      map.fitBounds(line.getBounds(), { ...getViewportPadding(), maxZoom: 15 });
    }
  }

  function renderNavLeg(points) {
    if (!map) return;
    navLegLayer.clearLayers();
    if (!points || points.length < 2) return;
    const halo = L.polyline(points, {
      color: '#0f172a',
      weight: 11,
      opacity: 0.28,
      lineJoin: 'round',
      lineCap: 'round',
    });
    const activeLine = L.polyline(points, {
      color: '#2563eb',
      weight: 7,
      opacity: 1,
      lineJoin: 'round',
      lineCap: 'round',
    });
    navLegLayer.addLayer(halo);
    navLegLayer.addLayer(activeLine);
  }

  function updateGpsMarker(pos, follow = true) {
    if (!map || !pos) return;
    const heading = Number.isFinite(pos.heading) ? pos.heading : 0;
    const hasHeading = Number.isFinite(pos.heading);
    const arrowHtml = hasHeading
      ? `<div class="gps-puck__arrow" style="transform: rotate(${heading}deg);"></div>`
      : '';
    const icon = L.divIcon({
      className: 'custom-pin-wrapper',
      html: `<div class="gps-puck">${arrowHtml}<div class="gps-puck__dot"></div></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
    if (!gpsMarker) {
      gpsMarker = L.marker([pos.lat, pos.lng], { icon, zIndexOffset: 1000, interactive: false }).addTo(map);
    } else {
      gpsMarker.setLatLng([pos.lat, pos.lng]);
      gpsMarker.setIcon(icon);
    }
    if (follow) {
      map.setView([pos.lat, pos.lng], Math.max(map.getZoom(), 16), { animate: true });
    }
  }

  function clearNavOverlay() {
    if (!map) return;
    navLegLayer.clearLayers();
    if (gpsMarker) {
      map.removeLayer(gpsMarker);
      gpsMarker = null;
    }
  }

  function renderMultiCarRoutes(cars, destination) {
    if (!map) return;
    markersLayer.clearLayers();
    routeLayer.clearLayers();
    originalRouteLayer.clearLayers();
    const bounds = [];

    cars.forEach((car, carIdx) => {
      if (car.route && car.route.geometry && car.route.geometry.length > 1) {
        const halo = L.polyline(car.route.geometry, {
          color: '#0f172a',
          weight: 8,
          opacity: 0.2,
          lineJoin: 'round',
          lineCap: 'round',
        });
        const line = L.polyline(car.route.geometry, {
          color: car.color,
          weight: 4.8,
          opacity: 0.94,
          lineJoin: 'round',
          lineCap: 'round',
        });
        line.bindTooltip(`רכב ${carIdx + 1}: ${car.driver.name}`, { sticky: true });
        routeLayer.addLayer(halo);
        routeLayer.addLayer(line);
        car.route.geometry.forEach((pt) => bounds.push(pt));
      }

      // Driver start marker
      const d = car.orderedPoints[0];
      if (d) {
        const dm = L.marker([d.lat, d.lng], {
          icon: createMarkerIcon({ text: `ר${carIdx + 1}`, variant: 'stop', color: car.color, photo: d.photo }),
          zIndexOffset: 520,
        }).bindPopup(buildPointPopupHtml(d, `רכב ${carIdx + 1} · נהג`, car.etas ? car.etas[0] : null));
        markersLayer.addLayer(dm);
        bounds.push([d.lat, d.lng]);
      }

      // Assigned passenger markers
      car.passengers.forEach((p, pIdx) => {
        const pm = L.marker([p.lat, p.lng], {
          icon: createMarkerIcon({ text: String(pIdx + 1), variant: 'stop', color: car.color, photo: p.photo }),
          zIndexOffset: 450 + pIdx,
        }).bindPopup(buildPointPopupHtml(p, `רכב ${carIdx + 1} · איסוף ${pIdx + 1}`, car.etas ? car.etas[pIdx + 1] : null));
        markersLayer.addLayer(pm);
        bounds.push([p.lat, p.lng]);
      });
    });

    if (destination) {
      const em = L.marker([destination.lat, destination.lng], {
        icon: createMarkerIcon({ text: 'ס', variant: 'end', photo: destination.photo }),
        zIndexOffset: 600,
      }).bindPopup(buildPointPopupHtml(destination, 'יעד משותף', null));
      markersLayer.addLayer(em);
      bounds.push([destination.lat, destination.lng]);
    }

    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { ...getViewportPadding(), maxZoom: 15 });
    }
  }

  function renderLiveCars(cars) {
    if (!map || !liveCarsLayer) return;
    liveCarsLayer.clearLayers();
    if (!Array.isArray(cars) || cars.length === 0) return;

    const now = Date.now();
    cars.forEach((car) => {
      if (!car || !Number.isFinite(car.lat) || !Number.isFinite(car.lng)) return;
      const color = safeColor(car.color) || '#1d4ed8';
      const ageSec = Math.max(0, Math.round((now - (car.updatedAt || now)) / 1000));
      const ageText = ageSec < 60 ? `לפני ${ageSec} שנ'` : `לפני ${Math.round(ageSec / 60)} דק'`;
      const icon = L.divIcon({
        className: 'custom-pin-wrapper',
        html: `<div class="live-car-pin" style="border-color:${color};"><span class="live-car-pin__dot" style="background:${color};"></span><span class="live-car-pin__label">${escapeHtml(car.name)}</span></div>`,
        iconSize: [120, 28],
        iconAnchor: [60, 14],
      });
      L.marker([car.lat, car.lng], { icon, zIndexOffset: 900 })
        .bindPopup(`<div class="map-popup" dir="rtl"><div class="popup-role">רכב חי</div><div class="popup-title">${escapeHtml(car.name)}</div><div class="popup-addr">עודכן ${ageText}</div></div>`)
        .addTo(liveCarsLayer);
    });
  }

  function clearRoutes() {
    if (!map) return;
    routeLayer.clearLayers();
    originalRouteLayer.clearLayers();
  }

  function showMapClickPopup(lat, lng, htmlContent) {
    if (!map) return;
    if (tempPopup) {
      map.closePopup(tempPopup);
    }
    tempPopup = L.popup({ maxWidth: 270 })
      .setLatLng([lat, lng])
      .setContent(htmlContent)
      .openOn(map);
  }

  function closePopup() {
    if (map) map.closePopup();
  }

  function focusPoint(lat, lng, zoom = 14) {
    if (!map) return;
    map.setView([lat, lng], zoom, { animate: true });
  }

  function invalidateSize() {
    if (map) {
      setTimeout(() => map.invalidateSize(), 150);
    }
  }

  app.map = {
    TILE_LAYERS,
    init,
    setLayer,
    setTrafficOverlay,
    enterPickMode,
    cancelPickMode,
    renderPoints,
    renderRoutes,
    renderMultiCarRoutes,
    renderLiveCars,
    renderNavLeg,
    updateGpsMarker,
    clearNavOverlay,
    clearRoutes,
    showMapClickPopup,
    closePopup,
    focusPoint,
    invalidateSize,
  };
})(window.RouteApp);
