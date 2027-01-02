/* Main Application Controller — בדרך */
(function (app) {
  const { storage, geocoder, optimizer, links, map, icon } = app;

  const state = {
    start: null,
    stops: [],
    end: null,
    result: null,
    settings: storage.getSettings(),
    friends: storage.getFriends(),
    history: storage.getHistory(),
    pickerTarget: 'stop',
    modalCoords: null,
    modalColor: storage.AVATAR_COLORS[0],
    modalPhoto: '',
    modalCategory: 'friend',
    savedFilter: 'all', // 'all' | 'friend' | 'place'
    sheetSnap: 'half', // 'peek' | 'half' | 'full'
    deferredInstallPrompt: null,
    pickedIndices: new Set(),
    pendingSharedPoint: null,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeColor(color, fallback = '#1f2937') {
    const val = String(color || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;
  }

  function formatAddressHtml(addr) {
    const text = String(addr || '');
    if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(text.trim())) {
      return `<span dir="ltr" style="unicode-bidi:isolate;display:inline-block;">${escapeHtml(text)}</span>`;
    }
    return escapeHtml(text);
  }

  function showToast(message, type = 'info') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type !== 'info' ? 'toast--' + type : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.18s ease';
      setTimeout(() => el.remove(), 200);
    }, 2800);
  }

  function safePhoto(photo) {
    return storage.isSafePhotoDataUrl(photo) ? photo : '';
  }

  function avatarInnerHtml(name, photo) {
    const clean = safePhoto(photo);
    if (clean) {
      return `<img class="avatar-img" src="${clean}" alt="" />`;
    }
    return escapeHtml(name ? name[0] : 'ח');
  }

  function compressAvatarFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        reject(new Error('נא לבחור תמונת JPG, PNG או WebP'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('שגיאה בקריאת הקובץ'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('לא ניתן לטעון את התמונה'));
        img.onload = () => {
          const size = 160;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          // Center-crop square
          const side = Math.min(img.width, img.height);
          const sx = (img.width - side) / 2;
          const sy = (img.height - side) / 2;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
          if (!storage.isSafePhotoDataUrl(dataUrl)) {
            reject(new Error('התמונה גדולה מדי'));
            return;
          }
          resolve(dataUrl);
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function normalizePoint(raw, fallbackLabel = '') {
    return {
      uid: raw.uid || storage.generateId(),
      friendId: raw.friendId || raw.id || null,
      label: raw.label || raw.name || fallbackLabel || raw.address || '',
      address: raw.address || `${Number(raw.lat).toFixed(5)}, ${Number(raw.lng).toFixed(5)}`,
      lat: Number(raw.lat),
      lng: Number(raw.lng),
      note: raw.note || '',
      color: raw.color || '',
      photo: safePhoto(raw.photo),
    };
  }

  function pointDisplayText(point) {
    if (!point) return '';
    if (point.label && point.label !== point.address) {
      return `${point.label} — ${point.address}`;
    }
    return point.address;
  }

  /* ======================== BOTTOM SHEET (MOBILE) ======================== */
  function setSheetSnap(snap) {
    state.sheetSnap = snap;
    const sheet = $('mainSheet');
    sheet.classList.remove('is-snap-peek', 'is-snap-half', 'is-snap-full');
    sheet.style.height = '';
    sheet.classList.add(`is-snap-${snap}`);
  }

  function setupBottomSheetDrag() {
    const handle = $('sheetHandle');
    const sheet = $('mainSheet');
    let startY = 0;
    let startHeight = 0;
    let dragging = false;

    const cycleSnap = () => {
      const next =
        state.sheetSnap === 'peek'
          ? 'half'
          : state.sheetSnap === 'half'
            ? 'full'
            : 'half';
      setSheetSnap(next);
    };

    handle.addEventListener('pointerdown', (e) => {
      if (window.innerWidth > 860) return;
      dragging = true;
      startY = e.clientY;
      startHeight = sheet.getBoundingClientRect().height;
      sheet.classList.add('is-dragging');
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = startY - e.clientY;
      const minH = 148;
      const maxH = window.innerHeight * 0.92;
      const nextH = Math.max(minH, Math.min(maxH, startHeight + dy));
      sheet.style.height = `${nextH}px`;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('is-dragging');
      const dy = Math.abs(startY - e.clientY);
      if (dy < 6) {
        sheet.style.height = '';
        cycleSnap();
        return;
      }
      const ratio = sheet.getBoundingClientRect().height / window.innerHeight;
      if (ratio < 0.32) setSheetSnap('peek');
      else if (ratio < 0.72) setSheetSnap('half');
      else setSheetSnap('full');
    };

    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        cycleSnap();
      }
    });
  }

  function isEditableField(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    const t = (el.type || 'text').toLowerCase();
    return ['text', 'search', 'url', 'tel', 'number', 'password', 'email'].includes(t);
  }

  function setupMobileKeyboardHandling() {
    const sheet = $('mainSheet');
    let blurTimer = null;
    let baselineHeight = window.innerHeight;

    const closeKeyboardUi = () => {
      sheet.classList.remove('is-keyboard-open');
    };

    sheet.addEventListener('focusin', (e) => {
      if (window.innerWidth > 860 || !isEditableField(e.target)) return;
      clearTimeout(blurTimer);
      sheet.style.height = '';
      sheet.classList.add('is-keyboard-open');
      const target = e.target;
      setTimeout(() => {
        if (document.activeElement === target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 180);
    });

    sheet.addEventListener('focusout', (e) => {
      if (!isEditableField(e.target)) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        const active = document.activeElement;
        if (!active || !sheet.contains(active) || !isEditableField(active)) {
          closeKeyboardUi();
        }
      }, 120);
    });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (window.innerWidth > 860) {
          closeKeyboardUi();
          return;
        }
        const vh = window.visualViewport.height;
        if (vh > baselineHeight) baselineHeight = vh;
        const active = document.activeElement;
        if (vh >= baselineHeight * 0.85 && (!active || !sheet.contains(active) || !isEditableField(active))) {
          closeKeyboardUi();
        }
      });
    }
  }

  /* ======================== TABS ======================== */
  function switchTab(tabName) {
    document.querySelectorAll('.tab-bar__item').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('is-active', panel.id === `tab-${tabName}`);
    });
    if (window.innerWidth <= 860 && state.sheetSnap === 'peek') {
      setSheetSnap('half');
    }
    if (tabName === 'friends') renderFriendsList();
    if (tabName === 'history') renderHistoryList();
    $('sheetScroll').scrollTop = 0;
  }

  /* ======================== AUTOCOMPLETE ======================== */
  function attachAutocomplete({ inputEl, listEl, onSelect, includeFriends = true }) {
    let debounceTimer = null;
    let activeAbort = null;

    function hide() {
      listEl.hidden = true;
      listEl.innerHTML = '';
    }

    function renderItems(friendMatches, geoMatches, loading = false, errorMsg = '') {
      const parts = [];

      friendMatches.forEach((f, idx) => {
        const kindLabel = f.category === 'place' ? 'מקום' : 'חבר';
        parts.push(`
          <button type="button" class="ac-item" data-kind="friend" data-idx="${idx}">
            <span class="ac-avatar ac-avatar--friend" style="background:${safeColor(f.color)}">${avatarInnerHtml(f.name, f.photo)}</span>
            <span class="ac-text">
              <span class="ac-title">${escapeHtml(f.name)} <span class="ac-tag">${kindLabel}</span></span>
              <span class="ac-sub">${formatAddressHtml(f.address)}</span>
            </span>
          </button>
        `);
      });

      geoMatches.forEach((g, idx) => {
        parts.push(`
          <button type="button" class="ac-item" data-kind="geo" data-idx="${idx}">
            <span class="ac-avatar">${icon('mapPin', 14)}</span>
            <span class="ac-text">
              <span class="ac-title">${escapeHtml(g.label)}</span>
              <span class="ac-sub">${escapeHtml(g.sublabel)}</span>
            </span>
          </button>
        `);
      });

      if (loading && parts.length === 0) {
        parts.push('<div class="ac-status">מחפש כתובות...</div>');
      } else if (loading) {
        parts.push('<div class="ac-status">מחפש תוצאות נוספות...</div>');
      } else if (errorMsg && parts.length === 0) {
        parts.push(`<div class="ac-status">${escapeHtml(errorMsg)}</div>`);
      } else if (parts.length === 0) {
        parts.push('<div class="ac-status">לא נמצאו תוצאות. ניתן לבחור ישירות במפה.</div>');
      }

      listEl.innerHTML = parts.join('');
      listEl.hidden = false;

      listEl.querySelectorAll('.ac-item').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const idx = Number(btn.dataset.idx);
          if (btn.dataset.kind === 'friend') {
            const f = friendMatches[idx];
            onSelect(normalizePoint({ ...f, friendId: f.id, label: f.name }));
          } else {
            const g = geoMatches[idx];
            onSelect(normalizePoint({ label: g.label, address: g.address, lat: g.lat, lng: g.lng }));
          }
          hide();
        });
      });
    }

    function filterFriends(q) {
      if (!includeFriends) return [];
      const needle = q.trim().toLowerCase();
      if (!needle) return state.friends.slice(0, 5);
      return state.friends
        .filter((f) =>
          f.name.toLowerCase().includes(needle) ||
          f.address.toLowerCase().includes(needle) ||
          (f.note && f.note.toLowerCase().includes(needle))
        )
        .slice(0, 5);
    }

    inputEl.addEventListener('input', () => {
      const q = inputEl.value.trim();
      clearTimeout(debounceTimer);
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }

      const friendMatches = filterFriends(q);

      if (q.length < 2) {
        if (friendMatches.length > 0 && document.activeElement === inputEl) {
          renderItems(friendMatches, []);
        } else {
          hide();
        }
        return;
      }

      // Immediate coordinate parse without loading flash
      const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (coordMatch) {
        const lat = Number(coordMatch[1]);
        const lng = Number(coordMatch[2]);
        if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          const text = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
          renderItems(friendMatches, [{ label: text, sublabel: 'קואורדינטות', address: text, lat, lng }], false);
          return;
        }
      }

      renderItems(friendMatches, [], true);
      debounceTimer = setTimeout(async () => {
        activeAbort = new AbortController();
        try {
          const geoMatches = await geocoder.searchAddress(q, activeAbort.signal);
          renderItems(friendMatches, geoMatches, false);
        } catch (err) {
          if (err.name === 'AbortError') return;
          renderItems(friendMatches, [], false, 'שגיאה בחיפוש, ניתן לבחור במפה');
        }
      }, 340);
    });

    inputEl.addEventListener('focus', () => {
      if (window.innerWidth <= 860 && inputEl.closest('.composer') && state.sheetSnap === 'peek') {
        setSheetSnap('half');
      }
      if (inputEl.value.trim().length === 0 && includeFriends && state.friends.length > 0) {
        renderItems(state.friends.slice(0, 5), []);
      }
    });

    inputEl.addEventListener('blur', () => {
      setTimeout(hide, 150);
    });
  }

  /* ======================== ROUTE STATE ======================== */
  function invalidateResult() {
    state.result = null;
    state.pickedIndices = new Set();
    $('resultsCard').hidden = true;
    $('driveBar').hidden = true;
    map.clearRoutes();
    syncMapPoints(false);
  }

  function setStart(point, fit = true) {
    state.start = point ? normalizePoint(point) : null;
    $('startInput').value = state.start ? pointDisplayText(state.start) : '';
    $('clearStartBtn').hidden = !state.start;
    invalidateResult();
    if (fit && state.start) syncMapPoints(true);
  }

  function setEnd(point, fit = true) {
    state.end = point ? normalizePoint(point) : null;
    $('endInput').value = state.end ? pointDisplayText(state.end) : '';
    $('clearEndBtn').hidden = !state.end;
    invalidateResult();
    if (fit && state.end) syncMapPoints(true);
  }

  function addStop(point, fit = true) {
    const normalized = normalizePoint(point);
    const exists = state.stops.some(
      (s) =>
        (normalized.friendId && s.friendId === normalized.friendId) ||
        (Math.abs(s.lat - normalized.lat) < 0.00005 && Math.abs(s.lng - normalized.lng) < 0.00005)
    );
    if (exists) {
      showToast('העצירה כבר קיימת במסלול');
      return false;
    }
    state.stops.push(normalized);
    renderStopsList();
    invalidateResult();
    if (fit) syncMapPoints(true);
    return true;
  }

  function removeStop(uid) {
    state.stops = state.stops.filter((s) => s.uid !== uid);
    renderStopsList();
    invalidateResult();
  }

  function moveStop(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= state.stops.length) return;
    const temp = state.stops[index];
    state.stops[index] = state.stops[target];
    state.stops[target] = temp;
    renderStopsList();
    invalidateResult();
  }

  function renderStopsList() {
    const list = $('stopsList');
    const countLabel = $('stopsCountLabel');

    if (state.stops.length === 0) {
      list.innerHTML = '';
      countLabel.textContent = 'ללא עצירות ביניים';
      return;
    }

    countLabel.textContent =
      state.stops.length === 1 ? 'עצירה אחת' : `${state.stops.length} עצירות ביניים`;

    list.innerHTML = state.stops
      .map((s, idx) => {
        const badgeStyle = s.color ? `style="background:${safeColor(s.color)}"` : '';
        const name = s.label || s.address;
        const showAddr = s.label && s.label !== s.address;
        const hasPhoto = !!safePhoto(s.photo);
        const railBadge = hasPhoto
          ? `<span class="rail-num rail-num--photo" title="${idx + 1}"><img class="avatar-img" src="${safePhoto(s.photo)}" alt="" /></span>`
          : `<span class="rail-num" ${badgeStyle}>${idx + 1}</span>`;
        return `
          <li>
            <div class="composer-row">
              <div class="rail-col">
                <span class="rail-line rail-line--top"></span>
                ${railBadge}
                <span class="rail-line"></span>
              </div>
              <div class="composer-field stop-display">
                <div class="stop-display__title">${escapeHtml(name)}</div>
                ${showAddr ? `<div class="stop-display__sub">${formatAddressHtml(s.address)}</div>` : ''}
              </div>
              <div class="composer-tools">
                <button type="button" class="icon-btn" data-action="up" data-idx="${idx}" title="העלה" ${idx === 0 ? 'disabled' : ''}>${icon('arrowUp', 15)}</button>
                <button type="button" class="icon-btn" data-action="down" data-idx="${idx}" title="הורד" ${idx === state.stops.length - 1 ? 'disabled' : ''}>${icon('arrowDown', 15)}</button>
                <button type="button" class="icon-btn icon-btn--danger" data-action="remove" data-uid="${escapeHtml(s.uid)}" title="הסר">${icon('x', 14)}</button>
              </div>
            </div>
          </li>
        `;
      })
      .join('');

    list.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'up') moveStop(Number(btn.dataset.idx), -1);
        if (action === 'down') moveStop(Number(btn.dataset.idx), 1);
        if (action === 'remove') removeStop(btn.dataset.uid);
      });
    });
  }

  function syncMapPoints(fit = false, etas = null) {
    const activeStops = state.result ? state.result.orderedStops : state.stops;
    map.renderPoints({
      start: state.start,
      stops: activeStops,
      end: state.end,
      etas,
      fit,
    });
  }

  /* ======================== OPTIMIZATION ======================== */
  async function runOptimization() {
    if (!state.start || !state.end) {
      showToast('יש לבחור נקודת התחלה ויעד סופי', 'error');
      return;
    }

    const btn = $('optimizeBtn');
    const spinner = $('optimizeSpinner');
    const label = $('optimizeBtnLabel');
    btn.disabled = true;
    spinner.hidden = false;
    label.textContent = 'מחשב מסלול...';

    try {
      const result = await optimizer.optimizeRoute({
        start: state.start,
        stops: state.stops,
        end: state.end,
        metric: state.settings.metric,
        tomtomApiKey: state.settings.tomtomMode === 'proxy' ? '' : (state.settings.tomtomApiKey || ''),
        tomtomProxyUrl: state.settings.tomtomMode === 'proxy' ? (state.settings.tomtomProxyUrl || '') : '',
        departureTime: state.settings.departureTime || '',
        avoidTolls: !!state.settings.avoidTolls,
      });

      state.result = result;
      state.pickedIndices = new Set();
      renderResults();
      if (window.innerWidth <= 860) {
        setSheetSnap('half');
      }
      $('resultsCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      showToast(err.message || 'שגיאה בחישוב המסלול', 'error');
    } finally {
      btn.disabled = false;
      spinner.hidden = true;
      label.textContent = 'חשב מסלול אופטימלי';
    }
  }

  function renderResults() {
    const res = state.result;
    if (!res) return;

    $('resultsCard').hidden = false;
    const isTomTom = res.matrixSource === 'tomtom' || res.routeSource === 'tomtom';
    const isValhalla = res.matrixSource === 'valhalla' || res.routeSource === 'valhalla';
    const isRealData = isTomTom || isValhalla || (res.matrixSource === 'osrm' && res.routeSource === 'osrm');
    const sourceBadge = $('routeSourceBadge');
    if (isTomTom) {
      sourceBadge.textContent = 'פקקים חיים · TomTom';
      sourceBadge.className = 'source-tag-btn source-tag--live';
    } else if (isRealData) {
      sourceBadge.textContent = 'ללא פקקים חיים · הפעל בחינם';
      sourceBadge.className = 'source-tag-btn';
    } else {
      sourceBadge.textContent = 'הערכה משוערת';
      sourceBadge.className = 'source-tag-btn source-tag--estimate';
    }

    const tollBadge = $('resTollBadge');
    if (res.avoidTolls) {
      tollBadge.textContent = res.hasToll ? 'כולל אגרה הכרחית' : 'ללא כבישי אגרה';
      tollBadge.className = res.hasToll ? 'toll-pill' : 'toll-pill toll-pill--free';
      tollBadge.hidden = false;
    } else if (res.hasToll) {
      tollBadge.textContent = 'כולל כביש אגרה';
      tollBadge.className = 'toll-pill';
      tollBadge.hidden = false;
    } else {
      tollBadge.hidden = true;
    }

    const delayTile = $('resTrafficDelayTile');
    const totalDelaySec = Number(res.totalTrafficDelay) || 0;
    if (isTomTom && totalDelaySec >= 60) {
      const delayMins = Math.round(totalDelaySec / 60);
      delayTile.textContent = `+${delayMins} דק' פקקים`;
      delayTile.classList.toggle('delay-pill--heavy', delayMins >= 15);
      delayTile.hidden = false;
    } else {
      delayTile.hidden = true;
    }

    $('resTotalDuration').textContent = optimizer.formatDuration(res.totalDuration);
    $('resTotalDistance').textContent = optimizer.formatDistance(res.totalDistance);

    const savingsTile = $('resSavingsTile');
    const savedSec = res.savedDuration;
    const savedMeters = res.savedDistance;
    if (res.originalOrderChanged && (savedSec >= 30 || savedMeters >= 200)) {
      savingsTile.hidden = false;
      $('resSavingsValue').textContent =
        res.metric === 'distance'
          ? optimizer.formatDistance(savedMeters)
          : optimizer.formatDuration(savedSec);
    } else {
      savingsTile.hidden = true;
    }

    const noteEl = $('resOrderNote');
    if (res.orderedStops.length <= 1) {
      noteEl.textContent = 'מסלול ישיר';
    } else if (res.originalOrderChanged) {
      noteEl.textContent = res.metric === 'distance'
        ? 'הסדר עודכן למרחק קצר יותר (פחות ק"מ)'
        : 'הסדר עודכן לזמן נסיעה קצר יותר (פחות דק\')';
    } else {
      noteEl.textContent = 'הסדר הנוכחי הוא האופטימלי';
    }

    $('showOriginalToggleWrap').hidden = !res.originalRoute;
    $('showOriginalToggle').checked = !!state.settings.showOriginal;

    const etas = optimizer.computeEtas(state.settings.departureTime, res.legs);
    const shareText = links.buildShareText(res, etas, state.settings);
    $('whatsappShareBtn').href = links.buildWhatsAppUrl(shareText);

    const fuelBar = $('resFuelSummary');
    const fuel = links.computeFuelEstimate(res.totalDistance, state.settings, res.orderedStops.length);
    if (fuel) {
      fuelBar.hidden = false;
      fuelBar.innerHTML = `<span>דלק: <strong>${fuel.liters.toFixed(1)} ל'</strong> · <strong>${Math.round(fuel.totalCost)} ₪</strong></span><span><strong>~${Math.round(fuel.perPerson)} ₪</strong> לאדם (÷${fuel.splitCount})</span>`;
    } else {
      fuelBar.hidden = true;
    }

    const nextStopTarget = getNextStopTarget(res);
    const chunks = links.buildGoogleMapsChunks(res.orderedPoints);
    const primaryGmaps = chunks[0];
    const extraChunks = chunks.slice(1);
    $('gmapsLinksWrap').innerHTML = `
      <a class="btn-gmaps" href="${escapeHtml(primaryGmaps.url)}" target="_blank" rel="noopener noreferrer" title="פתח מסלול מלא ב-Google Maps">
        ${icon('navigation', 14)}
        <span>פתח ב-Google Maps</span>
      </a>
      <a class="btn-waze-main" href="${escapeHtml(links.buildWazeUrl(nextStopTarget.point))}" target="_blank" rel="noopener noreferrer" title="פתח עצירה הבאה ב-Waze">
        ${icon('navigation', 14)}
        <span>פתח ב-Waze</span>
      </a>
      ${extraChunks.length > 0 ? `<div class="gmaps-extra-links">${extraChunks.map((ch) => `<a class="btn-gmaps" href="${escapeHtml(ch.url)}" target="_blank" rel="noopener noreferrer">${icon('navigation', 14)}<span>${escapeHtml(ch.label)}</span></a>`).join('')}</div>` : ''}
    `;

    renderDriveBar(res, etas);

    const list = $('itineraryList');
    list.innerHTML = res.orderedPoints
      .map((p, idx) => {
        const isStart = idx === 0;
        const isEnd = idx === res.orderedPoints.length - 1;
        const isStop = !isStart && !isEnd;
        const isPicked = state.pickedIndices.has(idx);
        const variant = isStart ? 'start' : isEnd ? 'end' : 'stop';
        const markerText = isStart ? 'ה' : isEnd ? 'ס' : isPicked ? icon('check', 13) : String(idx);
        const markerStyle = isStop && !isPicked && p.color ? `style="background:${safeColor(p.color)}"` : '';
        const name = p.label || (isStart ? 'נקודת התחלה' : isEnd ? 'יעד סופי' : `עצירה ${idx}`);
        const showAddr = p.address && p.address !== name;
        const etaBadge = etas && etas[idx] ? `<span class="tl-eta">${escapeHtml(etas[idx])}</span>` : '';

        let legHtml = '';
        if (idx > 0 && res.legs[idx - 1]) {
          const leg = res.legs[idx - 1];
          const baseLeg = `${optimizer.formatDuration(leg.duration)} · ${optimizer.formatDistance(leg.distance)}`;
          const legDelay = Number(leg.trafficDelay) || 0;
          if (isTomTom && legDelay >= 60) {
            const dMins = Math.round(legDelay / 60);
            const heavyCls = dMins >= 6 ? 'leg-delay-badge--heavy' : '';
            legHtml = `${escapeHtml(baseLeg)} · <span class="leg-delay-badge ${heavyCls}">+${dMins} דק' עומס</span>`;
          } else {
            legHtml = escapeHtml(baseLeg);
          }
        } else if (isStart) {
          legHtml = 'יציאה';
        }

        const wazeBtn = !isStart
          ? `<a class="waze-link" href="${escapeHtml(links.buildWazeUrl(p))}" target="_blank" rel="noopener noreferrer">Waze ${icon('external', 11)}</a>`
          : '';

        const stopPhoto = isStop && !isPicked ? safePhoto(p.photo) : '';
        const dotCls = stopPhoto ? `tl-dot tl-dot--${variant} tl-dot--photo` : `tl-dot tl-dot--${variant}`;
        const dotInner = stopPhoto ? `<img class="avatar-img" src="${stopPhoto}" alt="" />` : markerText;
        const dotHtml = isStop
          ? `<button type="button" class="tl-pick-toggle" data-pick-idx="${idx}" title="${isPicked ? 'סמן כלא נאסף' : 'סמן שנאסף'}"><span class="${dotCls}" ${markerStyle}>${dotInner}</span></button>`
          : `<span class="${dotCls}" ${markerStyle}>${dotInner}</span>`;

        return `
          <li class="timeline-step ${isPicked ? 'is-picked' : ''}">
            ${dotHtml}
            <div class="tl-body">
              <div class="tl-top">
                <span class="tl-title">${escapeHtml(name)}</span>
                ${etaBadge}
              </div>
              ${showAddr ? `<div class="tl-addr">${formatAddressHtml(p.address)}</div>` : ''}
              <div class="tl-footer">
                <span class="tl-leg">${legHtml}</span>
                ${wazeBtn}
              </div>
            </div>
          </li>
        `;
      })
      .join('');

    list.querySelectorAll('.tl-pick-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.pickIdx);
        if (state.pickedIndices.has(idx)) state.pickedIndices.delete(idx);
        else state.pickedIndices.add(idx);
        renderResults();
      });
    });

    syncMapPoints(false, etas);
    map.renderRoutes({
      optimalGeometry: res.route.geometry,
      originalGeometry: res.originalRoute ? res.originalRoute.geometry : null,
      showOriginal: state.settings.showOriginal,
    });
  }

  function getNextStopTarget(res) {
    const totalStops = res.orderedStops.length;
    const endIdx = res.orderedPoints.length - 1;
    let nextIdx = -1;
    for (let i = 1; i <= totalStops; i++) {
      if (!state.pickedIndices.has(i)) {
        nextIdx = i;
        break;
      }
    }
    const isDestination = nextIdx === -1;
    const targetIdx = isDestination ? endIdx : nextIdx;
    return {
      isDestination,
      nextIdx,
      totalStops,
      targetIdx,
      point: res.orderedPoints[targetIdx],
      leg: res.legs[targetIdx - 1],
    };
  }

  function renderDriveBar(res, etas) {
    const bar = $('driveBar');
    if (!res || !res.orderedPoints || res.orderedPoints.length < 2) {
      bar.hidden = true;
      return;
    }

    const { isDestination, nextIdx, totalStops, targetIdx, point: target, leg } = getNextStopTarget(res);

    bar.hidden = false;
    $('driveBarStep').textContent = isDestination
      ? totalStops > 0 ? 'כל החברים נאספו · יעד סופי' : 'ניווט ישיר ליעד'
      : `איסוף הבא (${nextIdx} מתוך ${totalStops})`;
    $('driveBarName').textContent = target.label || target.address;

    const metaParts = [];
    if (etas && etas[targetIdx]) metaParts.push(`הגעה ${etas[targetIdx]}`);
    if (leg) {
      metaParts.push(optimizer.formatDuration(leg.duration));
      metaParts.push(optimizer.formatDistance(leg.distance));
    }
    $('driveBarMeta').textContent = metaParts.join(' · ');
    $('driveBarWazeBtn').href = links.buildWazeUrl(target);

    const doneBtn = $('driveBarDoneBtn');
    doneBtn.hidden = isDestination;
    doneBtn.dataset.targetIdx = String(targetIdx);
  }

  /* ======================== SHARED LOCATION RECEIVER ======================== */
  function setupShareReceiver() {
    const closeShared = () => {
      $('sharedLinkModal').hidden = true;
      state.pendingSharedPoint = null;
    };

    $('closeSharedModalBtn').addEventListener('click', closeShared);
    $('sharedLinkModal').addEventListener('click', (e) => {
      if (e.target === $('sharedLinkModal')) closeShared();
    });

    $('sharedSetStartBtn').addEventListener('click', () => {
      if (state.pendingSharedPoint) setStart(state.pendingSharedPoint);
      closeShared();
      switchTab('route');
      showToast('נקודת התחלה עודכנה', 'success');
    });
    $('sharedAddStopBtn').addEventListener('click', () => {
      if (state.pendingSharedPoint && addStop(state.pendingSharedPoint)) {
        showToast('נוסף לעצירות האיסוף', 'success');
      }
      closeShared();
      switchTab('route');
    });
    $('sharedSetEndBtn').addEventListener('click', () => {
      if (state.pendingSharedPoint) setEnd(state.pendingSharedPoint);
      closeShared();
      switchTab('route');
      showToast('יעד סופי עודכן', 'success');
    });
    $('sharedSaveFriendBtn').addEventListener('click', () => {
      const pt = state.pendingSharedPoint;
      closeShared();
      if (pt) openFriendModal(null, pt);
    });

    window.BaderechShare = {
      async onText(rawText) {
        const text = String(rawText || '').trim().slice(0, 4000);
        if (!text) return;
        // Handle one-tap traffic setup, group invite, or shared event links!
        if (tryImportTrafficSetupFromText(text)) return;
        if (app.sharedUi && app.sharedUi.tryImportSharedLinks(text)) {
          switchTab('shared');
          return;
        }
        showToast('מעבד מיקום שהתקבל...');
        try {
          const parsed = geocoder.parseMapLink(text);
          let point = null;
          if (parsed && parsed.lat !== undefined) {
            const addr = await geocoder.reverseGeocode(parsed.lat, parsed.lng);
            point = normalizePoint({
              label: parsed.label || addr,
              address: addr,
              lat: parsed.lat,
              lng: parsed.lng,
            });
          } else {
            const q = parsed && parsed.query ? parsed.query : text;
            const matches = await geocoder.searchAddress(q);
            if (matches.length > 0) {
              point = normalizePoint(matches[0]);
            }
          }
          if (!point) {
            showToast('לא זוהה מיקום בקישור', 'error');
            return;
          }
          state.pendingSharedPoint = point;
          $('sharedLinkName').textContent = point.label || point.address;
          $('sharedLinkAddr').textContent = point.address;
          $('sharedLinkModal').hidden = false;
        } catch {
          showToast('שגיאה בקליטת המיקום', 'error');
        }
      },
    };
  }

  /* ======================== MAP PICK & CLICK ======================== */
  function startMapPick(labelText, onPicked) {
    $('mapPickBannerText').textContent = labelText;
    $('mapPickBanner').hidden = false;
    if (window.innerWidth <= 860) {
      setSheetSnap('peek');
    }

    map.enterPickMode(async (lat, lng) => {
      $('mapPickBanner').hidden = true;
      showToast('מאתר כתובת...');
      const address = await geocoder.reverseGeocode(lat, lng);
      onPicked({ lat, lng, address, label: address });
      if (window.innerWidth <= 860) {
        setSheetSnap('half');
      }
    });
  }

  function cancelMapPick() {
    map.cancelPickMode();
    $('mapPickBanner').hidden = true;
  }

  async function handleGenericMapClick(lat, lng) {
    map.showMapClickPopup(
      lat,
      lng,
      '<div class="map-popup" dir="rtl"><div class="popup-role">מיקום במפה</div><div class="popup-title">טוען כתובת...</div></div>'
    );

    const address = await geocoder.reverseGeocode(lat, lng);
    const point = { lat, lng, address, label: address };

    const container = document.createElement('div');
    container.className = 'map-popup';
    container.dir = 'rtl';
    container.innerHTML = `
      <div class="popup-role">מיקום במפה</div>
      <div class="popup-title">${escapeHtml(address)}</div>
      <div class="popup-addr" dir="ltr" style="text-align:right">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
      <div class="popup-actions">
        <button type="button" class="popup-btn" data-act="start">הגדר כהתחלה</button>
        <button type="button" class="popup-btn" data-act="stop">הוסף כעצירת איסוף</button>
        <button type="button" class="popup-btn" data-act="end">הגדר כיעד</button>
        <button type="button" class="popup-btn" data-act="save">שמור בספר חברים</button>
      </div>
    `;

    container.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        map.closePopup();
        if (act === 'start') {
          setStart(point);
          switchTab('route');
        } else if (act === 'stop') {
          addStop(point);
          switchTab('route');
        } else if (act === 'end') {
          setEnd(point);
          switchTab('route');
        } else if (act === 'save') {
          openFriendModal(null, point);
        }
      });
    });

    map.showMapClickPopup(lat, lng, container);
  }

  /* ======================== FRIENDS MANAGER ======================== */
  function refreshFriendsState() {
    state.friends = storage.getFriends();
    const badge = $('friendsCountBadge');
    badge.textContent = String(state.friends.length);
    badge.hidden = state.friends.length === 0;
    renderFriendsList();
  }

  function renderFriendsList() {
    const q = ($('friendsSearchInput').value || '').trim().toLowerCase();
    const list = $('friendsList');
    const empty = $('friendsEmptyState');

    const filtered = state.friends.filter((f) => {
      const cat = storage.isSafeCategory(f.category);
      if (state.savedFilter !== 'all' && cat !== state.savedFilter) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.address.toLowerCase().includes(q) ||
        (f.note && f.note.toLowerCase().includes(q)) ||
        (f.phone && f.phone.includes(q))
      );
    });

    if (state.friends.length === 0) {
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    if (filtered.length === 0) {
      const emptyMsg = state.savedFilter === 'place'
        ? 'אין עדיין מקומות שמורים. לחץ "+ הוסף" ובחר "מקום".'
        : state.savedFilter === 'friend'
          ? 'אין חברים תואמים.'
          : 'אין תוצאות לחיפוש';
      list.innerHTML = `<div class="empty-inline">${emptyMsg}</div>`;
      return;
    }

    list.innerHTML = filtered
      .map((f) => {
        const isPlace = storage.isSafeCategory(f.category) === 'place';
        const kindTag = isPlace
          ? '<span class="kind-tag kind-tag--place">מקום</span>'
          : '<span class="kind-tag">חבר</span>';
        const isStart = state.start && state.start.friendId === f.id;
        const isEnd = state.end && state.end.friendId === f.id;
        const isStop = state.stops.some((s) => s.friendId === f.id);
        const extras = [f.phone || '', f.note || ''].filter(Boolean).join(' · ');

        return `
          <li class="friend-row">
            <div class="friend-row__head">
              <div class="avatar" style="background:${safeColor(f.color)}">${avatarInnerHtml(f.name, f.photo)}</div>
              <div class="friend-row__info">
                <div class="friend-row__name">${escapeHtml(f.name)}${kindTag}</div>
                <div class="friend-row__addr">${formatAddressHtml(f.address)}</div>
                ${extras ? `<div class="friend-row__extra">${escapeHtml(extras)}</div>` : ''}
              </div>
              <div class="composer-tools">
                <button type="button" class="icon-btn" data-act="focus" data-id="${escapeHtml(f.id)}" title="הצג במפה">${icon('mapPin', 15)}</button>
                <button type="button" class="icon-btn" data-act="edit" data-id="${escapeHtml(f.id)}" title="עריכה">${icon('edit', 14)}</button>
                <button type="button" class="icon-btn icon-btn--danger" data-act="delete" data-id="${escapeHtml(f.id)}" title="מחיקה">${icon('trash', 14)}</button>
              </div>
            </div>
            <div class="friend-row__assign">
              <button type="button" class="assign-btn ${isStart ? 'is-active' : ''}" data-act="set-start" data-id="${escapeHtml(f.id)}">
                ${isStart ? icon('check', 13) : ''}<span>התחלה</span>
              </button>
              <button type="button" class="assign-btn ${isStop ? 'is-active' : ''}" data-act="add-stop" data-id="${escapeHtml(f.id)}">
                ${isStop ? icon('check', 13) : icon('plus', 13)}<span>איסוף</span>
              </button>
              <button type="button" class="assign-btn ${isEnd ? 'is-active' : ''}" data-act="set-end" data-id="${escapeHtml(f.id)}">
                ${isEnd ? icon('check', 13) : ''}<span>יעד</span>
              </button>
            </div>
          </li>
        `;
      })
      .join('');

    list.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const f = state.friends.find((item) => item.id === id);
        if (!f) return;
        const act = btn.dataset.act;
        const asPoint = normalizePoint({ ...f, friendId: f.id, label: f.name });

        if (act === 'set-start') {
          setStart(asPoint);
          renderFriendsList();
          showToast(`${f.name} הוגדר כהתחלה`, 'success');
        } else if (act === 'add-stop') {
          if (addStop(asPoint)) showToast(`${f.name} נוסף לעצירות`, 'success');
          renderFriendsList();
        } else if (act === 'set-end') {
          setEnd(asPoint);
          renderFriendsList();
          showToast(`${f.name} הוגדר כיעד`, 'success');
        } else if (act === 'focus') {
          map.focusPoint(f.lat, f.lng, 15);
          if (window.innerWidth <= 860) setSheetSnap('peek');
        } else if (act === 'edit') {
          openFriendModal(f);
        } else if (act === 'delete') {
          if (confirm(`למחוק את "${f.name}"?`)) {
            storage.deleteFriend(f.id);
            refreshFriendsState();
            showToast('נמחק');
          }
        }
      });
    });
  }

  function renderModalPhotoPreview() {
    const preview = $('friendPhotoPreview');
    const nameVal = ($('friendNameInput').value || '').trim();
    preview.style.background = safeColor(state.modalColor);
    preview.innerHTML = avatarInnerHtml(nameVal, state.modalPhoto);
    $('removeFriendPhotoBtn').hidden = !state.modalPhoto;
    $('chooseFriendPhotoBtn').textContent = state.modalPhoto ? 'החלף תמונה' : 'הוסף תמונה';
  }

  function renderColorPalette() {
    $('friendColorPalette').innerHTML = storage.AVATAR_COLORS.map(
      (color) => `
        <button
          type="button"
          class="color-swatch ${color === state.modalColor ? 'is-selected' : ''}"
          style="background:${color}"
          data-color="${color}"
          aria-label="צבע"
        ></button>
      `
    ).join('');

    $('friendColorPalette')
      .querySelectorAll('.color-swatch')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          state.modalColor = btn.dataset.color;
          renderColorPalette();
          renderModalPhotoPreview();
        });
      });
  }

  function updateModalCoordsHint() {
    const hint = $('friendCoordsHint');
    if (state.modalCoords) {
      hint.textContent = `מיקום נעול (${state.modalCoords.lat.toFixed(5)}, ${state.modalCoords.lng.toFixed(5)})`;
      hint.classList.add('is-valid');
    } else {
      hint.textContent = 'בחר תוצאה מהרשימה או מהמפה לדיוק מרבי';
      hint.classList.remove('is-valid');
    }
  }

  function syncModalCategoryUi() {
    const isPlace = state.modalCategory === 'place';
    document.querySelectorAll('#friendCategoryToggle .segmented__btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.category === state.modalCategory);
    });
    $('friendNameLabel').textContent = isPlace ? 'שם המקום' : 'שם החבר או כינוי';
    $('friendNameInput').placeholder = isPlace ? 'לדוגמה: מסעדה, בית, משרד' : 'לדוגמה: דני, מאיה';
    $('friendNoteLabel').textContent = isPlace ? 'הערה למקום' : 'הערה לאיסוף';
    $('friendNoteInput').placeholder = isPlace ? 'חניה, שעות פתיחה או קוד כניסה' : 'ליד הכניסה הראשית';
    $('friendModalTitle').textContent = $('friendEditId').value
      ? (isPlace ? 'עריכת מקום' : 'עריכת חבר')
      : (isPlace ? 'מקום חדש' : 'חבר חדש');
  }

  function openFriendModal(friend = null, presetLocation = null) {
    $('friendModal').hidden = false;
    $('friendEditId').value = friend ? friend.id : '';
    $('saveFriendSubmitBtn').textContent = friend ? 'עדכן' : 'שמור';

    state.modalCategory = friend
      ? storage.isSafeCategory(friend.category)
      : (state.savedFilter === 'place' ? 'place' : 'friend');

    $('friendNameInput').value = friend ? friend.name : '';
    $('friendAddressInput').value = friend
      ? friend.address
      : presetLocation
        ? presetLocation.address
        : '';
    $('friendPhoneInput').value = friend ? friend.phone || '' : '';
    $('friendNoteInput').value = friend ? friend.note || '' : '';

    state.modalColor = friend
      ? friend.color || storage.pickColor(0)
      : storage.pickColor(state.friends.length);
    state.modalPhoto = friend ? safePhoto(friend.photo) : '';
    state.modalCoords = friend
      ? { lat: friend.lat, lng: friend.lng }
      : presetLocation
        ? { lat: presetLocation.lat, lng: presetLocation.lng }
        : null;

    syncModalCategoryUi();
    renderColorPalette();
    renderModalPhotoPreview();
    updateModalCoordsHint();
    setTimeout(() => $('friendNameInput').focus(), 40);
  }

  function closeFriendModal() {
    $('friendModal').hidden = true;
  }

  async function handleFriendFormSubmit(e) {
    e.preventDefault();
    const editId = $('friendEditId').value;
    const name = $('friendNameInput').value.trim();
    const addressText = $('friendAddressInput').value.trim();

    if (!name || !addressText) {
      showToast('יש למלא שם וכתובת', 'error');
      return;
    }

    if (!state.modalCoords) {
      showToast('מאתר מיקום...');
      try {
        const matches = await geocoder.searchAddress(addressText);
        if (!matches.length) {
          showToast('לא נמצאה כתובת תואמת. נסה לבחור במפה.', 'error');
          return;
        }
        state.modalCoords = { lat: matches[0].lat, lng: matches[0].lng };
      } catch {
        showToast('שגיאה באיתור הכתובת', 'error');
        return;
      }
    }

    const payload = {
      category: state.modalCategory,
      name,
      address: addressText,
      lat: state.modalCoords.lat,
      lng: state.modalCoords.lng,
      phone: $('friendPhoneInput').value.trim(),
      note: $('friendNoteInput').value.trim(),
      color: state.modalColor,
      photo: state.modalPhoto,
    };

    if (editId) {
      storage.updateFriend(editId, payload);
      if (state.start && state.start.friendId === editId) {
        setStart({ ...payload, friendId: editId, label: payload.name }, false);
      }
      if (state.end && state.end.friendId === editId) {
        setEnd({ ...payload, friendId: editId, label: payload.name }, false);
      }
      state.stops = state.stops.map((s) =>
        s.friendId === editId ? normalizePoint({ ...s, ...payload, label: payload.name }) : s
      );
      renderStopsList();
      showToast('הכתובת עודכנה', 'success');
    } else {
      storage.addFriend(payload);
      showToast(`${payload.name} נשמר`, 'success');
    }

    closeFriendModal();
    refreshFriendsState();
    switchTab('friends');
  }

  /* ======================== PICKER MODAL ======================== */
  function openPickerModal(target) {
    state.pickerTarget = target;
    const titles = {
      start: 'בחירת נקודת התחלה',
      end: 'בחירת יעד סופי',
      stop: 'הוספת חבר לעצירות',
    };
    $('pickerModalTitle').textContent = titles[target] || 'חברים שמורים';
    $('pickerSearchInput').value = '';
    $('pickerModal').hidden = false;
    renderPickerList();
    setTimeout(() => $('pickerSearchInput').focus(), 40);
  }

  function closePickerModal() {
    $('pickerModal').hidden = true;
  }

  function renderPickerList() {
    const q = ($('pickerSearchInput').value || '').trim().toLowerCase();
    const list = $('pickerList');
    const empty = $('pickerEmptyHint');

    if (state.friends.length === 0) {
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    const filtered = state.friends.filter(
      (f) => !q || f.name.toLowerCase().includes(q) || f.address.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      list.innerHTML = '<div class="empty-inline">אין תוצאות</div>';
      return;
    }

    list.innerHTML = filtered
      .map((f) => {
        return `
          <li>
            <button type="button" class="picker-item" data-id="${escapeHtml(f.id)}">
              <span class="avatar" style="width:32px;height:32px;font-size:13px;background:${safeColor(f.color)}">${avatarInnerHtml(f.name, f.photo)}</span>
              <span class="picker-item__meta">
                <div class="friend-row__name" style="font-size:13.5px">${escapeHtml(f.name)}</div>
                <div class="friend-row__addr">${formatAddressHtml(f.address)}</div>
              </span>
            </button>
          </li>
        `;
      })
      .join('');

    list.querySelectorAll('.picker-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = state.friends.find((item) => item.id === btn.dataset.id);
        if (!f) return;
        const point = normalizePoint({ ...f, friendId: f.id, label: f.name });
        if (state.pickerTarget === 'start') setStart(point);
        else if (state.pickerTarget === 'end') setEnd(point);
        else if (addStop(point)) showToast(`${f.name} נוסף לעצירות`, 'success');
        closePickerModal();
      });
    });
  }

  /* ======================== HISTORY ======================== */
  function saveCurrentRouteToHistory() {
    if (!state.result || !state.start || !state.end) return;
    storage.addHistory({
      start: state.start,
      stops: state.result.orderedStops,
      end: state.end,
      totalDuration: state.result.totalDuration,
      totalDistance: state.result.totalDistance,
      metric: state.result.metric,
    });
    renderHistoryList();
    showToast('המסלול נשמר', 'success');
  }

  function renderHistoryList() {
    const list = $('historyList');
    const empty = $('historyEmptyState');
    state.history = storage.getHistory();

    if (state.history.length === 0) {
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    list.innerHTML = state.history
      .map((item) => {
        const date = new Date(item.savedAt).toLocaleString('he-IL', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        const stopsNames = (item.stops || []).map((s) => s.label || s.address).join(' · ');
        return `
          <div class="history-row">
            <div class="history-row__title">${escapeHtml(item.start.label || item.start.address)} ← ${escapeHtml(item.end.label || item.end.address)}</div>
            ${stopsNames ? `<div class="history-row__meta">${escapeHtml(stopsNames)}</div>` : ''}
            <div class="history-row__meta">${optimizer.formatDuration(item.totalDuration)} · ${optimizer.formatDistance(item.totalDistance)} · ${date}</div>
            <div class="history-row__actions">
              <button type="button" class="btn-outline" data-act="load" data-id="${escapeHtml(item.id)}">טען מסלול</button>
              <button type="button" class="icon-btn icon-btn--danger" data-act="del" data-id="${escapeHtml(item.id)}" title="מחק">${icon('trash', 15)}</button>
            </div>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (btn.dataset.act === 'del') {
          storage.deleteHistory(id);
          renderHistoryList();
          showToast('הוסר');
          return;
        }
        const entry = state.history.find((h) => h.id === id);
        if (!entry) return;
        setStart(entry.start, false);
        setEnd(entry.end, false);
        state.stops = (entry.stops || []).map((s) => normalizePoint(s));
        renderStopsList();
        switchTab('route');
        runOptimization();
      });
    });
  }

  /* ======================== DEMO & BACKUP ======================== */
  function loadDemoRoute() {
    setStart({ label: 'בית (תל אביב)', address: 'כיכר רבין, תל אביב', lat: 32.0809, lng: 34.7806 }, false);
    state.stops = [
      normalizePoint({ label: 'דני (רחובות)', address: 'הרצל 180, רחובות', lat: 31.8948, lng: 34.8113, color: '#b45309' }),
      normalizePoint({ label: 'נועה (גבעתיים)', address: 'כצנלסון 50, גבעתיים', lat: 32.0722, lng: 34.8087, color: '#7c3aed' }),
      normalizePoint({ label: 'עומר (ראשון לציון)', address: 'רוטשילד 60, ראשון לציון', lat: 31.9642, lng: 34.8044, color: '#0f766e' }),
      normalizePoint({ label: 'מאיה (חולון)', address: 'סוקולוב 70, חולון', lat: 32.0158, lng: 34.7795, color: '#be123c' }),
    ];
    setEnd({ label: 'יעד (ירושלים)', address: 'שדרות בן צבי, ירושלים', lat: 31.7819, lng: 35.2096 }, false);
    renderStopsList();
    invalidateResult();
    syncMapPoints(true);
    showToast('נטען מסלול לדוגמה');
  }

  function exportFriends() {
    if (state.friends.length === 0) {
      showToast('אין כתובות לייצוא');
      return;
    }
    const blob = new Blob([storage.exportFriendsJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `baderech-friends-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const res = storage.importFriendsJson(String(reader.result));
        refreshFriendsState();
        showToast(`יובאו ${res.added} כתובות`, 'success');
      } catch {
        showToast('קובץ לא תקין', 'error');
      }
    };
    reader.readAsText(file);
  }

  /* ======================== GEOLOCATION ======================== */
  function locateUser(assignStart = true) {
    if (!navigator.geolocation) {
      showToast('איתור מיקום אינו נתמך', 'error');
      return;
    }
    showToast('מאתר מיקום...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        if (assignStart) {
          const address = await geocoder.reverseGeocode(lat, lng);
          setStart({ label: 'המיקום שלי', address, lat, lng });
          showToast('נקודת ההתחלה עודכנה', 'success');
        } else {
          map.focusPoint(lat, lng, 15);
        }
      },
      () => showToast('אין הרשאת מיקום', 'error'),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  /* ======================== IN-APP UPDATER ======================== */
  function formatBytesMb(bytes) {
    if (!bytes || bytes <= 0) return '';
    return bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function setupUpdater() {
    const hasNative = !!(window.AndroidUpdater && typeof window.AndroidUpdater.checkForUpdate === 'function');
    const currentVer = hasNative ? window.AndroidUpdater.getAppVersion() : 'web';
    $('updateCurrentVer').textContent = hasNative ? `v${currentVer}` : 'Web / PWA';

    const statusEl = $('updateStatusText');
    const notesEl = $('updateNotesBox');
    const progWrap = $('updateProgressWrap');
    const progBar = $('updateProgressBar');
    const installBtn = $('startUpdateActionBtn');
    const recheckBtn = $('recheckUpdateBtn');
    const dot = $('updateAvailableDot');

    function setUpdateStatus(text, tone = '') {
      statusEl.textContent = text;
      statusEl.className = `update-status ${tone ? 'update-status--' + tone : ''}`;
    }

    function openUpdateModal() {
      $('updateModal').hidden = false;
      triggerCheck();
    }

    function triggerCheck() {
      notesEl.hidden = true;
      progWrap.hidden = true;
      progBar.style.width = '0%';
      installBtn.hidden = true;
      recheckBtn.disabled = true;
      setUpdateStatus('בודק עדכונים...');

      if (hasNative) {
        window.AndroidUpdater.checkForUpdate();
        return;
      }

      // Web / PWA refresh path
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then(async (reg) => {
          try {
            if (reg) await reg.update();
            recheckBtn.disabled = false;
            if (reg && (reg.waiting || reg.installing)) {
              dot.hidden = false;
              setUpdateStatus('גרסה חדשה זמינה. לחץ לעדכון וטעינה מחדש.', 'ok');
              installBtn.textContent = 'טען גרסה חדשה';
              installBtn.hidden = false;
            } else {
              setUpdateStatus('האפליקציה מעודכנת לגרסה האחרונה.', 'ok');
            }
          } catch {
            recheckBtn.disabled = false;
            setUpdateStatus('לא ניתן לבדוק עדכון כרגע.', 'error');
          }
        });
      } else {
        recheckBtn.disabled = false;
        setUpdateStatus('לרענון גרסת הדפדפן, טען את העמוד מחדש.');
      }
    }

    window.BaderechUpdate = {
      onStatus(payload) {
        const { state: st, message, version, notes, size, progress } = payload || {};
        recheckBtn.disabled = false;

        if (st === 'up_to_date') {
          dot.hidden = true;
          progWrap.hidden = true;
          installBtn.hidden = true;
          notesEl.hidden = true;
          setUpdateStatus(`האפליקציה מעודכנת (v${version || currentVer}).`, 'ok');
        } else if (st === 'available') {
          dot.hidden = false;
          progWrap.hidden = true;
          const sizeTxt = size ? ` · ${formatBytesMb(size)}` : '';
          setUpdateStatus(`גרסה חדשה זמינה: v${version}${sizeTxt}`, 'ok');
          if (notes) {
            notesEl.textContent = notes;
            notesEl.hidden = false;
          } else {
            notesEl.hidden = true;
          }
          installBtn.textContent = `התקן עדכון v${version}`;
          installBtn.disabled = false;
          installBtn.hidden = false;
        } else if (st === 'downloading') {
          progWrap.hidden = false;
          progBar.style.width = `${Math.max(2, Number(progress) || 0)}%`;
          installBtn.disabled = true;
          recheckBtn.disabled = true;
          setUpdateStatus(`מוריד עדכון... ${Number(progress) || 0}%`);
        } else if (st === 'installing') {
          progWrap.hidden = false;
          progBar.style.width = '100%';
          installBtn.disabled = false;
          setUpdateStatus('בודק חתימה ופותח התקנה...', 'ok');
        } else if (st === 'permission_required') {
          progWrap.hidden = true;
          installBtn.disabled = false;
          setUpdateStatus('אשר "התקנה ממקור זה" לאפליקציית בדרך וחזור ללחוץ שוב.', 'error');
        } else if (st === 'error') {
          progWrap.hidden = true;
          installBtn.disabled = false;
          setUpdateStatus(message || 'שגיאה בבדיקת העדכון.', 'error');
        }
      },
    };

    $('checkUpdateBtn').addEventListener('click', openUpdateModal);
    $('recheckUpdateBtn').addEventListener('click', triggerCheck);
    $('closeUpdateModalBtn').addEventListener('click', () => ($('updateModal').hidden = true));
    $('updateModal').addEventListener('click', (e) => {
      if (e.target === $('updateModal')) $('updateModal').hidden = true;
    });
    installBtn.addEventListener('click', () => {
      if (hasNative) {
        window.AndroidUpdater.downloadAndInstallUpdate();
      } else {
        window.location.reload();
      }
    });

    // Silent background check shortly after launch inside the Android APK
    if (hasNative) {
      setTimeout(() => {
        try {
          window.AndroidUpdater.checkForUpdate();
        } catch {}
      }, 2200);
    }
  }

  /* ======================== LIVE TRAFFIC SETTINGS ======================== */
  function hasActiveTrafficConfig() {
    return !!(
      (state.settings.tomtomProxyUrl && state.settings.tomtomProxyUrl.trim()) ||
      (state.settings.tomtomApiKey && state.settings.tomtomApiKey.trim())
    );
  }

  function applyTrafficConfig(config) {
    if (config.proxy) {
      const cleanProxy = optimizer.normalizeProxyUrl(config.proxy);
      if (!cleanProxy) return false;
      state.settings = storage.saveSettings({
        tomtomMode: 'proxy',
        tomtomProxyUrl: cleanProxy,
        showTraffic: true,
      });
      return true;
    }
    if (config.key) {
      const cleanKey = String(config.key).trim();
      if (!cleanKey || cleanKey.length > 128) return false;
      state.settings = storage.saveSettings({
        tomtomMode: 'key',
        tomtomApiKey: cleanKey,
        showTraffic: true,
      });
      return true;
    }
    return false;
  }

  function tryImportTrafficSetupFromText(text) {
    const match = String(text || '').match(/#traffic=([a-zA-Z0-9\-_.:/%]+)/);
    if (!match) return false;
    try {
      const params = new URLSearchParams(decodeURIComponent(match[1]));
      const proxy = params.get('proxy') || '';
      const key = params.get('key') || '';
      if (!proxy && !key) return false;
      const label = proxy ? `שרת הפרוקסי (${proxy})` : 'מפתח TomTom משותף';
      if (confirm(`להפעיל פקקים בזמן אמת דרך ${label}?`)) {
        if (applyTrafficConfig({ proxy, key })) {
          syncTrafficUiGlobal();
          showToast('פקקים בזמן אמת הופעלו בהצלחה', 'success');
          if (state.start && state.end && state.result) runOptimization();
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  let syncTrafficUiGlobal = () => {};

  function setupTrafficSettings() {
    let activeMode = state.settings.tomtomMode === 'proxy' || (state.settings.tomtomProxyUrl && !state.settings.tomtomApiKey)
      ? 'proxy'
      : 'key';

    const syncModePanes = () => {
      document.querySelectorAll('#trafficModeToggle .segmented__btn').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.mode === activeMode)
      );
      $('trafficKeyPane').hidden = activeMode !== 'key';
      $('trafficProxyPane').hidden = activeMode !== 'proxy';
    };

    const syncTrafficUi = () => {
      const hasConfig = hasActiveTrafficConfig();
      const usingProxy = !!(state.settings.tomtomProxyUrl && state.settings.tomtomProxyUrl.trim());
      $('trafficStatusDot').hidden = !hasConfig;
      $('trafficLayerToggle').checked = !!(hasConfig && state.settings.showTraffic);
      $('copyTrafficInviteBtn').hidden = !hasConfig;

      const statusEl = $('trafficKeyStatus');
      if (usingProxy) {
        statusEl.textContent = 'פקקים חיים פעילים דרך שרת פרוקסי (ללא חשיפת מפתח).';
        statusEl.classList.add('is-valid');
      } else if (state.settings.tomtomApiKey) {
        statusEl.textContent = 'מפתח TomTom שמור מקומית · פקקים בזמן אמת פעילים.';
        statusEl.classList.add('is-valid');
      } else {
        statusEl.textContent = 'כרגע פועל במצב חינמי ללא פקקים חיים (Valhalla / OSRM).';
        statusEl.classList.remove('is-valid');
      }
      map.setTrafficOverlay(
        state.settings.showTraffic,
        state.settings.tomtomApiKey,
        state.settings.tomtomProxyUrl
      );
      syncModePanes();
    };
    syncTrafficUiGlobal = syncTrafficUi;

    const openModal = () => {
      activeMode = state.settings.tomtomMode === 'proxy' || (state.settings.tomtomProxyUrl && !state.settings.tomtomApiKey)
        ? 'proxy'
        : 'key';
      $('tomtomKeyInput').value = state.settings.tomtomApiKey || '';
      $('tomtomProxyInput').value = state.settings.tomtomProxyUrl || '';
      syncTrafficUi();
      $('trafficModal').hidden = false;
    };

    document.querySelectorAll('#trafficModeToggle .segmented__btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMode = btn.dataset.mode;
        syncModePanes();
      });
    });

    $('trafficSettingsBtn').addEventListener('click', openModal);
    $('routeSourceBadge').addEventListener('click', openModal);
    $('closeTrafficModalBtn').addEventListener('click', () => ($('trafficModal').hidden = true));
    $('trafficModal').addEventListener('click', (e) => {
      if (e.target === $('trafficModal')) $('trafficModal').hidden = true;
    });

    $('saveTomtomKeyBtn').addEventListener('click', async () => {
      const btn = $('saveTomtomKeyBtn');
      const statusEl = $('trafficKeyStatus');
      btn.disabled = true;
      btn.textContent = 'בודק...';
      statusEl.classList.remove('is-valid');

      try {
        if (activeMode === 'proxy') {
          const rawUrl = $('tomtomProxyInput').value.trim();
          if (!rawUrl) throw new Error('הזן כתובת HTTPS של ה-Cloudflare Worker');
          statusEl.textContent = 'בודק חיבור לפרוקסי...';
          const cleanProxy = await optimizer.validateTomTomProxy(rawUrl);
          state.settings = storage.saveSettings({
            tomtomMode: 'proxy',
            tomtomProxyUrl: cleanProxy,
            showTraffic: true,
          });
        } else {
          const key = $('tomtomKeyInput').value.trim();
          if (!key) throw new Error('הזן מפתח TomTom או עבור ללשונית "שרת פרוקסי"');
          statusEl.textContent = 'מאמת מפתח מול TomTom...';
          await optimizer.validateTomTomKey(key);
          state.settings = storage.saveSettings({
            tomtomMode: 'key',
            tomtomApiKey: key,
            tomtomProxyUrl: '',
            showTraffic: true,
          });
        }
        syncTrafficUi();
        $('trafficModal').hidden = true;
        showToast('פקקים בזמן אמת הופעלו', 'success');
        if (state.start && state.end && state.result) runOptimization();
      } catch (err) {
        statusEl.textContent = err.message || 'שגיאה באימות';
        showToast(err.message || 'שגיאה באימות', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'בדוק ושמור';
      }
    });

    $('copyTrafficInviteBtn').addEventListener('click', async () => {
      const usingProxy = !!(state.settings.tomtomProxyUrl && state.settings.tomtomProxyUrl.trim());
      const payload = usingProxy
        ? `proxy=${encodeURIComponent(state.settings.tomtomProxyUrl.trim())}`
        : `key=${encodeURIComponent(state.settings.tomtomApiKey.trim())}`;
      // URL fragment (#traffic=...) keeps the value out of HTTP server logs
      const inviteUrl = `https://www.roeetal.com/baderech/#traffic=${encodeURIComponent(payload)}`;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        showToast(
          usingProxy
            ? 'קישור הפעלה בטוח הועתק (ללא חשיפת המפתח)'
            : 'קישור הפעלה מהיר הועתק לחבר',
          'success'
        );
      } catch {
        showToast('לא ניתן להעתיק אוטומטית', 'error');
      }
    });

    $('clearTomtomKeyBtn').addEventListener('click', () => {
      state.settings = storage.saveSettings({ tomtomApiKey: '', tomtomProxyUrl: '', showTraffic: false });
      $('tomtomKeyInput').value = '';
      $('tomtomProxyInput').value = '';
      syncTrafficUi();
      showToast('ההגדרה הוסרה — חזרנו למצב החינמי ללא פקקים');
      if (state.start && state.end && state.result) runOptimization();
    });

    $('trafficLayerToggle').addEventListener('change', (e) => {
      const wantOn = e.target.checked;
      if (wantOn && !hasActiveTrafficConfig()) {
        e.target.checked = false;
        openModal();
        return;
      }
      state.settings = storage.saveSettings({ showTraffic: wantOn });
      map.setTrafficOverlay(wantOn, state.settings.tomtomApiKey, state.settings.tomtomProxyUrl);
    });

    // Check URL hash (#traffic=...) on launch and immediately strip it from address bar
    if (window.location.hash && window.location.hash.includes('#traffic=')) {
      const hashCopy = window.location.hash;
      try {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {}
      setTimeout(() => tryImportTrafficSetupFromText(hashCopy), 400);
    }

    syncTrafficUi();
  }

  /* ======================== IN-APP NAVIGATION HUD ======================== */
  function setupInAppNavigation() {
    const appRoot = document.querySelector('.app-root');
    const hud = $('navHud');
    const nextBtn = $('navHudNextBtn');

    function exitNavUi() {
      appRoot.classList.remove('is-navigating');
      hud.hidden = true;
      map.clearNavOverlay();
      map.invalidateSize();
      if (state.result) renderResults();
    }

    async function launchNavigation() {
      if (!state.result || !state.result.orderedPoints || state.result.orderedPoints.length < 2) {
        showToast('חשב קודם מסלול אופטימלי', 'error');
        return;
      }

      const targetInfo = getNextStopTarget(state.result);
      const startLegIndex = Math.max(0, targetInfo.targetIdx - 1);

      appRoot.classList.add('is-navigating');
      hud.hidden = false;
      $('navHudInstruction').textContent = 'מחשב הנחיות פנייה בעברית...';
      $('navHudDist').textContent = '—';
      $('navHudArrow').innerHTML = app.navigator.maneuverArrowSvg(0);
      map.invalidateSize();

      try {
        await app.navigator.start({
          orderedPoints: state.result.orderedPoints,
          startLegIndex,
          avoidTolls: !!state.settings.avoidTolls,
          cbs: {
            onLegLoaded(points) {
              map.renderNavLeg(points);
            },
            onPosition(pos, follow) {
              map.updateGpsMarker(pos, follow);
            },
            onUpdate(u) {
              $('navHudArrow').innerHTML = u.arrowSvg;
              $('navHudDist').textContent = u.distToTurnText || '—';
              $('navHudInstruction').textContent = u.maneuver.instruction || 'המשך במסלול';
              $('navHudEta').textContent = `הגעה ${u.etaClock}`;
              $('navHudRemTime').textContent = u.remTimeText;
              $('navHudRemDist').textContent = u.remDistText;
              $('navHudTarget').textContent = u.isFinal
                ? `יעד סופי · ${u.target.label || u.target.address}`
                : `עצירה ${u.stopNumber} מתוך ${u.totalStops} · ${u.target.label || u.target.address}`;
              nextBtn.hidden = u.isFinal;
              nextBtn.textContent = u.arrived ? 'נאסף · המשך' : 'נאסף · הבא';
              $('navVoiceOnIcon').hidden = !u.voiceEnabled;
              $('navVoiceOffIcon').hidden = u.voiceEnabled;
            },
            onArrival(target, legIdx, isFinal) {
              showToast(isFinal ? 'הגעת ליעד הסופי' : `הגעת אל ${target.label || 'העצירה'}`, 'success');
            },
            onStop() {
              exitNavUi();
            },
          },
        });
      } catch (err) {
        showToast(err.message || 'לא ניתן להתחיל ניווט', 'error');
        app.navigator.stop();
      }
    }

    $('startInAppNavBtn').addEventListener('click', launchNavigation);
    $('navHudExitBtn').addEventListener('click', () => app.navigator.stop());
    $('navHudMuteBtn').addEventListener('click', () => {
      const enabled = app.navigator.toggleVoice();
      $('navVoiceOnIcon').hidden = !enabled;
      $('navVoiceOffIcon').hidden = enabled;
      showToast(enabled ? 'הנחיות קוליות הופעלו' : 'הנחיות קוליות הושתקו');
    });
    $('navHudRecenterBtn').addEventListener('click', () => app.navigator.setFollowGps(true));
    nextBtn.addEventListener('click', async () => {
      if (state.result) {
        const info = getNextStopTarget(state.result);
        if (!info.isDestination) {
          state.pickedIndices.add(info.targetIdx);
        }
      }
      const hasMore = await app.navigator.advanceToNextLeg();
      if (!hasMore) {
        showToast('הניווט הסתיים', 'success');
      }
    });
  }

  /* ======================== PWA & INSTALL ======================== */
  function setupPwa() {
    const isNativeAndroid = /BaderechAndroid/i.test(navigator.userAgent);
    if (isNativeAndroid) {
      document.body.classList.add('is-native-android');
      $('installAppBtn').hidden = true;
      return;
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    const installBtn = $('installAppBtn');
    if (!isStandalone) {
      installBtn.hidden = false;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      installBtn.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      installBtn.hidden = true;
      showToast('האפליקציה הותקנה', 'success');
    });

    installBtn.addEventListener('click', async () => {
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        const choice = await state.deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          state.deferredInstallPrompt = null;
        }
      } else {
        $('installModal').hidden = false;
      }
    });

    $('closeInstallModalBtn').addEventListener('click', () => ($('installModal').hidden = true));
    $('gotItInstallBtn').addEventListener('click', () => ($('installModal').hidden = true));
    $('installModal').addEventListener('click', (e) => {
      if (e.target === $('installModal')) $('installModal').hidden = true;
    });
  }

  /* ======================== EVENTS ======================== */
  function bindEvents() {
    document.querySelectorAll('.tab-bar__item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    attachAutocomplete({ inputEl: $('startInput'), listEl: $('startSuggestions'), onSelect: (p) => setStart(p) });
    attachAutocomplete({ inputEl: $('endInput'), listEl: $('endSuggestions'), onSelect: (p) => setEnd(p) });
    attachAutocomplete({
      inputEl: $('addStopInput'),
      listEl: $('addStopSuggestions'),
      onSelect: (p) => {
        if (addStop(p)) {
          $('addStopInput').value = '';
          showToast(`${p.label || p.address} נוסף`, 'success');
        }
      },
    });
    attachAutocomplete({
      inputEl: $('friendAddressInput'),
      listEl: $('friendAddrSuggestions'),
      includeFriends: false,
      onSelect: (p) => {
        $('friendAddressInput').value = p.address;
        state.modalCoords = { lat: p.lat, lng: p.lng };
        updateModalCoordsHint();
      },
    });

    $('friendAddressInput').addEventListener('input', () => {
      state.modalCoords = null;
      updateModalCoordsHint();
    });

    $('clearStartBtn').addEventListener('click', () => setStart(null, false));
    $('clearEndBtn').addEventListener('click', () => setEnd(null, false));
    $('sameAsStartBtn').addEventListener('click', () => {
      if (!state.start) return showToast('בחר קודם נקודת התחלה');
      setEnd({ ...state.start, uid: storage.generateId() });
      showToast('הוגדר מסלול הלוך-חזור');
    });

    $('myLocationBtn').addEventListener('click', () => locateUser(true));
    $('mapLocateFab').addEventListener('click', () => locateUser(false));

    $('pickStartOnMapBtn').addEventListener('click', () =>
      startMapPick('בחר נקודת התחלה במפה', (p) => setStart(p))
    );
    $('pickEndOnMapBtn').addEventListener('click', () =>
      startMapPick('בחר יעד במפה', (p) => setEnd(p))
    );
    $('pickStopOnMapBtn').addEventListener('click', () =>
      startMapPick('בחר עצירת איסוף במפה', (p) => {
        addStop(p);
        showToast('העצירה נוספה', 'success');
      })
    );
    $('pickFriendAddrOnMapBtn').addEventListener('click', () => {
      closeFriendModal();
      startMapPick('בחר כתובת במפה', (p) => {
        $('friendModal').hidden = false;
        $('friendAddressInput').value = p.address;
        state.modalCoords = { lat: p.lat, lng: p.lng };
        updateModalCoordsHint();
      });
    });
    $('cancelPickModeBtn').addEventListener('click', cancelMapPick);

    $('pickStartFriendBtn').addEventListener('click', () => openPickerModal('start'));
    $('pickEndFriendBtn').addEventListener('click', () => openPickerModal('end'));
    $('openFriendPickerBtn').addEventListener('click', () => openPickerModal('stop'));
    $('closePickerModalBtn').addEventListener('click', closePickerModal);
    $('pickerSearchInput').addEventListener('input', renderPickerList);
    $('pickerModal').addEventListener('click', (e) => {
      if (e.target === $('pickerModal')) closePickerModal();
    });

    $('loadDemoBtn').addEventListener('click', loadDemoRoute);
    $('clearRouteBtn').addEventListener('click', () => {
      state.start = null;
      state.stops = [];
      state.end = null;
      $('startInput').value = '';
      $('endInput').value = '';
      $('addStopInput').value = '';
      $('clearStartBtn').hidden = true;
      $('clearEndBtn').hidden = true;
      renderStopsList();
      invalidateResult();
    });

    document.querySelectorAll('.segmented__btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.metric === state.settings.metric);
      btn.addEventListener('click', () => {
        state.settings = storage.saveSettings({ metric: btn.dataset.metric });
        document.querySelectorAll('.segmented__btn').forEach((b) =>
          b.classList.toggle('is-active', b.dataset.metric === state.settings.metric)
        );
        if (state.start && state.end && state.result) runOptimization();
      });
    });

    $('departureTimeInput').value = state.settings.departureTime || '';
    $('departureTimeInput').addEventListener('change', (e) => {
      state.settings = storage.saveSettings({ departureTime: e.target.value });
      if (state.result) renderResults();
    });

    $('avoidTollsToggle').checked = !!state.settings.avoidTolls;
    $('avoidTollsToggle').addEventListener('change', (e) => {
      state.settings = storage.saveSettings({ avoidTolls: e.target.checked });
      if (state.start && state.end && state.result) {
        runOptimization();
      }
    });

    // Fuel cost & split calculator controls
    const syncFuelInputs = () => {
      const enabled = !!state.settings.fuelCalcEnabled;
      $('fuelCalcToggle').checked = enabled;
      $('fuelInputsWrap').hidden = !enabled;
      $('fuelKmPerLiterInput').value = String(state.settings.fuelKmPerLiter || 12);
      $('fuelPriceInput').value = String(state.settings.fuelPricePerLiter || 7.2);
      $('fuelIncludeDriverToggle').checked = state.settings.fuelIncludeDriver !== false;
    };
    const updateFuel = (patch) => {
      state.settings = storage.saveSettings(patch);
      syncFuelInputs();
      if (state.result) renderResults();
      if (app.sharedUi && app.sharedUi.rerenderResult) app.sharedUi.rerenderResult();
    };
    $('fuelCalcToggle').addEventListener('change', (e) => updateFuel({ fuelCalcEnabled: e.target.checked }));
    $('fuelKmPerLiterInput').addEventListener('change', (e) => updateFuel({ fuelKmPerLiter: Number(e.target.value) || 12 }));
    $('fuelPriceInput').addEventListener('change', (e) => updateFuel({ fuelPricePerLiter: Number(e.target.value) || 7.2 }));
    $('fuelIncludeDriverToggle').addEventListener('change', (e) => updateFuel({ fuelIncludeDriver: e.target.checked }));
    syncFuelInputs();

    $('showOriginalToggle').addEventListener('change', (e) => {
      state.settings = storage.saveSettings({ showOriginal: e.target.checked });
      if (state.result) renderResults();
    });

    $('optimizeBtn').addEventListener('click', runOptimization);
    $('driveBarDoneBtn').addEventListener('click', () => {
      const idx = Number($('driveBarDoneBtn').dataset.targetIdx);
      if (Number.isFinite(idx) && idx > 0) {
        state.pickedIndices.add(idx);
        renderResults();
      }
    });

    $('copyShareBtn').addEventListener('click', async () => {
      if (!state.result) return;
      const etas = optimizer.computeEtas(state.settings.departureTime, state.result.legs);
      const text = links.buildShareText(state.result, etas, state.settings);
      try {
        await navigator.clipboard.writeText(text);
        showToast('הסיכום הועתק', 'success');
      } catch {
        showToast('לא ניתן להעתיק אוטומטית', 'error');
      }
    });
    $('saveRouteHistoryBtn').addEventListener('click', saveCurrentRouteToHistory);

    // Layer popover
    const layerPopover = $('layerPopover');
    layerPopover.addEventListener('click', (e) => e.stopPropagation());
    $('layerMenuToggleBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      layerPopover.hidden = !layerPopover.hidden;
    });
    document.addEventListener('click', () => {
      layerPopover.hidden = true;
    });
    if (!map.TILE_LAYERS[state.settings.mapLayer]) {
      state.settings = storage.saveSettings({ mapLayer: 'osm' });
    }
    document.querySelectorAll('.layer-option').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.layer === state.settings.mapLayer);
      btn.addEventListener('click', () => {
        const layer = btn.dataset.layer;
        state.settings = storage.saveSettings({ mapLayer: layer });
        map.setLayer(layer);
        document.querySelectorAll('.layer-option').forEach((b) =>
          b.classList.toggle('is-active', b.dataset.layer === layer)
        );
        layerPopover.hidden = true;
      });
    });

    // Friends
    $('addNewFriendBtn').addEventListener('click', () => openFriendModal());
    $('emptyAddFriendBtn').addEventListener('click', () => openFriendModal());
    $('closeFriendModalBtn').addEventListener('click', closeFriendModal);
    $('cancelFriendModalBtn').addEventListener('click', closeFriendModal);
    $('friendModal').addEventListener('click', (e) => {
      if (e.target === $('friendModal')) closeFriendModal();
    });
    $('friendForm').addEventListener('submit', handleFriendFormSubmit);
    document.querySelectorAll('#friendCategoryToggle .segmented__btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.modalCategory = storage.isSafeCategory(btn.dataset.category);
        syncModalCategoryUi();
      });
    });
    document.querySelectorAll('#savedCategoryFilters .filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.savedFilter = btn.dataset.filter;
        document.querySelectorAll('#savedCategoryFilters .filter-chip').forEach((b) =>
          b.classList.toggle('is-active', b.dataset.filter === state.savedFilter)
        );
        renderFriendsList();
      });
    });
    $('friendNameInput').addEventListener('input', renderModalPhotoPreview);
    $('chooseFriendPhotoBtn').addEventListener('click', () => $('friendPhotoInput').click());
    $('removeFriendPhotoBtn').addEventListener('click', () => {
      state.modalPhoto = '';
      renderModalPhotoPreview();
    });
    $('friendPhotoInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        state.modalPhoto = await compressAvatarFile(file);
        renderModalPhotoPreview();
        showToast('התמונה מוכנה לשמירה', 'success');
      } catch (err) {
        showToast(err.message || 'לא ניתן להשתמש בתמונה זו', 'error');
      }
    });
    $('friendsSearchInput').addEventListener('input', renderFriendsList);

    $('exportFriendsBtn').addEventListener('click', exportFriends);
    $('importFriendsBtn').addEventListener('click', () => $('importFriendsFile').click());
    $('importFriendsFile').addEventListener('change', (e) => {
      handleImportFile(e.target.files[0]);
      e.target.value = '';
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        cancelMapPick();
        closeFriendModal();
        closePickerModal();
        $('installModal').hidden = true;
        $('updateModal').hidden = true;
        $('sharedLinkModal').hidden = true;
        $('trafficModal').hidden = true;
        layerPopover.hidden = true;
        if (app.navigator && app.navigator.isActive()) {
          app.navigator.stop();
        }
      }
    });
  }

  function init() {
    map.init('map', {
      layer: state.settings.mapLayer,
      onMapClick: handleGenericMapClick,
    });
    bindEvents();
    setupBottomSheetDrag();
    setupMobileKeyboardHandling();
    setupPwa();
    setupUpdater();
    setupShareReceiver();
    setupTrafficSettings();
    setupInAppNavigation();
    if (app.sharedUi) {
      app.sharedUi.init({
        showToast,
        escapeHtml,
        safeColor,
        avatarInnerHtml,
        attachAutocomplete,
        refreshFriendsState,
        switchTab,
        startCarNavigation(car) {
          state.result = {
            orderedPoints: car.orderedPoints,
            orderedStops: car.passengers,
            legs: car.legs,
            route: car.route,
          };
          state.pickedIndices = new Set();
          $('startInAppNavBtn').click();
        },
      });
    }
    refreshFriendsState();
    renderStopsList();
    renderHistoryList();

    // Respect PWA shortcut ?tab=friends
    const tabParam = new URLSearchParams(window.location.search).get('tab');
    if (tabParam === 'friends' || tabParam === 'history') {
      switchTab(tabParam);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window.RouteApp);
