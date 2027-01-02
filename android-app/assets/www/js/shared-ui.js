/* Shared Event (Multi-Driver Carpool) & Friend Groups UI Controller */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const { storage, groups, carpool, optimizer, links, geocoder, map, icon } = app;
  const $ = (id) => document.getElementById(id);

  let eventState = groups.getActiveEvent();
  let lastCarpoolResult = null;
  let liveWatchId = null;
  let livePollTimer = null;
  let isWatchingCars = false;
  const myCarId = (() => {
    let id = localStorage.getItem('route_opt_my_car_id');
    if (!id) {
      id = 'car_' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('route_opt_my_car_id', id);
    }
    return id;
  })();

  function getEventRoomId() {
    if (!eventState.roomId || !/^[a-zA-Z0-9_-]{8,64}$/.test(eventState.roomId)) {
      eventState.roomId = 'ev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      persistEvent();
    }
    return eventState.roomId;
  }

  function getProxyBase() {
    const s = storage.getSettings();
    const raw = (s.tomtomProxyUrl || '').trim().replace(/\/+$/, '');
    return raw && raw.startsWith('https://') ? raw : '';
  }

  async function pollLiveCars() {
    const base = getProxyBase();
    if (!base || !isWatchingCars) return;
    try {
      const res = await fetch(`${base}/api/live/${encodeURIComponent(getEventRoomId())}`);
      if (!res.ok) {
        $('liveCarsStatusHint').textContent = res.status === 503
          ? 'הפרוקסי פעיל, אך חסר חיבור BADERECH_KV ב-Cloudflare.'
          : `שגיאה בקריאת מיקומים (${res.status})`;
        return;
      }
      const data = await res.json();
      const cars = Array.isArray(data.cars) ? data.cars : [];
      map.renderLiveCars(cars);
      $('liveCarsCountBadge').textContent = cars.length > 0 ? `${cars.length} חיים` : 'חי · 0';
      $('liveCarsCountBadge').classList.add('is-live');
      $('liveCarsStatusHint').textContent = cars.length > 0
        ? `מוצגים ${cars.length} רכבים בזמן אמת (מתעדכן כל 8 שנ').`
        : 'מחובר — ממתין לרכבים שישתפו מיקום.';
    } catch {
      $('liveCarsStatusHint').textContent = 'שגיאת חיבור לפרוקסי.';
    }
  }

  function startWatchingCars() {
    if (!getProxyBase()) {
      sharedToast('הגדר קודם כתובת Cloudflare Worker בהגדרות (גלגל שיניים)', 'error');
      return false;
    }
    isWatchingCars = true;
    $('toggleWatchCarsBtn').textContent = 'הסתר רכבים חיים';
    pollLiveCars();
    clearInterval(livePollTimer);
    livePollTimer = setInterval(pollLiveCars, 8000);
    return true;
  }

  function stopWatchingCars() {
    isWatchingCars = false;
    clearInterval(livePollTimer);
    livePollTimer = null;
    map.renderLiveCars([]);
    $('toggleWatchCarsBtn').textContent = 'הצג רכבים חיים';
    $('liveCarsCountBadge').textContent = 'כבוי';
    $('liveCarsCountBadge').classList.remove('is-live');
  }

  async function publishMyPosition(pos) {
    const base = getProxyBase();
    if (!base) return;
    const name = ($('liveMyNameInput').value || 'אני').trim().slice(0, 40);
    localStorage.setItem('route_opt_my_car_name', name);
    try {
      await fetch(`${base}/api/live/${encodeURIComponent(getEventRoomId())}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          carId: myCarId,
          name,
          color: '#1d4ed8',
          lat: pos.lat,
          lng: pos.lng,
          heading: Number.isFinite(pos.heading) ? pos.heading : null,
        }),
      });
    } catch {}
  }

  function setMyLiveSharing(enabled) {
    if (!enabled) {
      if (liveWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(liveWatchId);
        liveWatchId = null;
      }
      const base = getProxyBase();
      if (base) {
        fetch(`${base}/api/live/${encodeURIComponent(getEventRoomId())}/${encodeURIComponent(myCarId)}`, { method: 'DELETE' }).catch(() => {});
      }
      $('liveCarsStatusHint').textContent = 'שיתוף המיקום שלך כובה והוסר מהמפה.';
      return;
    }

    if (!getProxyBase()) {
      $('shareMyLiveCarToggle').checked = false;
      sharedToast('הגדר קודם כתובת Cloudflare Worker בהגדרות (גלגל שיניים)', 'error');
      return;
    }
    if (!navigator.geolocation) {
      $('shareMyLiveCarToggle').checked = false;
      sharedToast('איתור מיקום אינו נתמך במכשיר זה', 'error');
      return;
    }

    if (!isWatchingCars) startWatchingCars();
    let lastSent = 0;
    liveWatchId = navigator.geolocation.watchPosition(
      (p) => {
        const now = Date.now();
        if (now - lastSent < 7000) return;
        lastSent = now;
        publishMyPosition({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          heading: p.coords.heading,
        });
      },
      () => sharedToast('אין הרשאת מיקום לשיתוף חי', 'error'),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    sharedToast('שיתוף המיקום החי שלך הופעל (נמחק אוטומטית אחרי 4 שע\')', 'success');
  }
  let sharedToast = (msg, type) => console.log(msg, type);
  let sharedStartNav = null;
  let sharedEscape = (s) => String(s || '');
  let sharedSafeColor = (c) => c || '#1d4ed8';
  let sharedAvatarInner = (name, photo) => sharedEscape(name ? name[0] : 'ח');
  let sharedRefreshFavorites = () => {};

  function persistEvent() {
    groups.saveActiveEvent(eventState);
  }

  function renderGroupsSection() {
    const listEl = $('groupsList');
    const emptyEl = $('groupsEmptyHint');
    const allGroups = groups.getGroups();

    if (allGroups.length === 0) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = allGroups
      .map(
        (g) => `
          <li class="group-card">
            <div class="group-card__head">
              <div>
                <div class="group-card__name">${sharedEscape(g.name)}</div>
                <div class="group-card__meta">${g.members.length} כתובות שמורות</div>
              </div>
              <button type="button" class="icon-btn icon-btn--danger" data-act="del" data-id="${sharedEscape(g.id)}" title="מחק קבוצה">${icon('trash', 14)}</button>
            </div>
            <div class="group-card__actions">
              <button type="button" class="btn-outline" data-act="load-event" data-id="${sharedEscape(g.id)}">טען לאירוע</button>
              <button type="button" class="btn-outline" data-act="share" data-id="${sharedEscape(g.id)}">שלח קישור הצטרפות</button>
            </div>
          </li>
        `
      )
      .join('');

    listEl.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const g = groups.getGroups().find((item) => item.id === btn.dataset.id);
        if (!g) return;
        if (btn.dataset.act === 'del') {
          if (confirm(`למחוק את הקבוצה "${g.name}"?`)) {
            groups.deleteGroup(g.id);
            renderGroupsSection();
          }
        } else if (btn.dataset.act === 'load-event') {
          // Add only group members categorized as 'friend' into event participants
          let added = 0;
          for (const m of g.members) {
            if (m.category === 'place') continue;
            const dup = eventState.participants.some((p) => p.name === m.name);
            if (dup) continue;
            eventState.participants.push({
              id: storage.generateId(),
              name: m.name,
              location: { address: m.address, lat: m.lat, lng: m.lng },
              going: true,
              role: 'passenger',
              seats: 3,
              photo: '',
              color: m.color,
            });
            added++;
          }
          persistEvent();
          renderParticipants();
          sharedToast(`נטענו ${added} חברים מהקבוצה "${g.name}"`, 'success');
        } else if (btn.dataset.act === 'share') {
          const url = groups.buildGroupInviteUrl(g);
          try {
            await navigator.clipboard.writeText(`הצטרף לקבוצת "${g.name}" ב-בדרך (כל הכתובות המשותפות):\n${url}`);
            sharedToast('קישור ההצטרפות לקבוצה הועתק', 'success');
          } catch {
            sharedToast('לא ניתן להעתיק אוטומטית', 'error');
          }
        }
      });
    });
  }

  function renderParticipants() {
    const titleEl = $('sharedEventTitleInput');
    if (document.activeElement !== titleEl) {
      titleEl.value = eventState.title || '';
    }
    const timeEl = $('sharedArrivalTimeInput');
    if (document.activeElement !== timeEl) {
      timeEl.value = eventState.arrivalTime || '';
    }
    const destEl = $('sharedDestInput');
    if (document.activeElement !== destEl) {
      destEl.value = eventState.destination
        ? (eventState.destination.label && eventState.destination.label !== eventState.destination.address
            ? `${eventState.destination.label} — ${eventState.destination.address}`
            : eventState.destination.address)
        : '';
    }

    const listEl = $('sharedParticipantsList');
    const emptyEl = $('sharedParticipantsEmpty');
    const participants = eventState.participants || [];

    const driversCount = participants.filter((p) => p.going && p.role === 'driver').length;
    const passCount = participants.filter((p) => p.going && p.role === 'passenger').length;
    const totalSeats = participants
      .filter((p) => p.going && p.role === 'driver')
      .reduce((acc, p) => acc + Math.max(0, Number(p.seats) || 0), 0);
    $('sharedSummaryStats').textContent = `${driversCount} מסיעים (${totalSeats} מקומות) · ${passCount} נוסעים`;

    if (participants.length === 0) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = participants
      .map((p) => {
        const isDriver = p.role === 'driver';
        return `
          <li class="rsvp-row ${!p.going ? 'is-not-going' : ''}">
            <div class="rsvp-row__head">
              <div class="avatar" style="width:32px;height:32px;font-size:13px;background:${sharedSafeColor(p.color)}">${sharedAvatarInner(p.name, p.photo)}</div>
              <div class="rsvp-row__info">
                <div class="rsvp-row__name">${sharedEscape(p.name)}</div>
                <div class="rsvp-row__addr">${sharedEscape(p.location.address)}</div>
              </div>
              <button type="button" class="icon-btn icon-btn--danger" data-act="rm" data-id="${sharedEscape(p.id)}" title="הסר">${icon('x', 14)}</button>
            </div>
            <div class="rsvp-row__controls">
              <button type="button" class="rsvp-chip ${p.going ? 'is-going' : ''}" data-act="toggle-going" data-id="${sharedEscape(p.id)}">
                ${p.going ? 'מגיע' : 'לא מגיע'}
              </button>
              <button type="button" class="rsvp-chip ${p.going && isDriver ? 'is-driver' : ''}" data-act="toggle-role" data-id="${sharedEscape(p.id)}" ${!p.going ? 'disabled' : ''}>
                ${isDriver ? 'מסיע' : 'נוסע'}
              </button>
              ${isDriver && p.going ? `
                <label class="seats-picker">
                  <span>מקומות</span>
                  <select data-act="seats" data-id="${sharedEscape(p.id)}">
                    ${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${Number(p.seats) === n ? 'selected' : ''}>${n}</option>`).join('')}
                  </select>
                </label>
              ` : ''}
            </div>
          </li>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-act]').forEach((el) => {
      const id = el.dataset.id;
      const p = eventState.participants.find((item) => item.id === id);
      if (!p) return;
      const act = el.dataset.act;
      if (act === 'seats') {
        el.addEventListener('change', () => {
          p.seats = Math.max(1, Math.min(7, Number(el.value) || 3));
          persistEvent();
          renderParticipants();
        });
        return;
      }
      el.addEventListener('click', () => {
        if (act === 'rm') {
          eventState.participants = eventState.participants.filter((item) => item.id !== id);
        } else if (act === 'toggle-going') {
          p.going = !p.going;
        } else if (act === 'toggle-role') {
          p.role = p.role === 'driver' ? 'passenger' : 'driver';
          if (p.role === 'driver' && !p.seats) p.seats = 3;
        }
        persistEvent();
        renderParticipants();
      });
    });
  }

  function renderCarpoolResult(res) {
    const wrap = $('carpoolResultsWrap');
    if (!res) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    $('carpoolUnassignedBanner').hidden = res.unassigned.length === 0;
    if (res.unassigned.length > 0) {
      $('carpoolUnassignedBanner').textContent =
        `חסרים מקומות עבור: ${res.unassigned.map((u) => u.name).join(', ')} (הוסף מסיע או הגדל מקומות באוטו).`;
    }

    const settings = storage.getSettings();
    const shareText = carpool.buildCarpoolShareText(res, settings);
    $('carpoolWhatsappBtn').href = links.buildWhatsAppUrl(shareText);

    const list = $('carpoolCarsList');
    list.innerHTML = res.cars
      .map((car, idx) => {
        const gUrl = links.buildGoogleMapsUrl(car.orderedPoints);
        const firstStop = car.passengers[0] || car.orderedPoints[car.orderedPoints.length - 1];
        const wUrl = links.buildWazeUrl(firstStop);
        const departTxt = car.departClock ? `יציאה ${car.departClock} · ` : '';
        const fuel = links.computeFuelEstimate(car.totalDistance, settings, car.passengers.length);
        const fuelHtml = fuel
          ? `<div class="car-fuel-line">דלק: ${fuel.liters.toFixed(1)} ל' · ${Math.round(fuel.totalCost)} ₪ (~${Math.round(fuel.perPerson)} ₪ לאדם)</div>`
          : '';
        const stopsHtml = car.passengers.length === 0
          ? '<div class="car-card__empty">נסיעה ישירה ליעד (ללא נוסעים נוספים)</div>'
          : `<ol class="car-stops">${car.passengers.map((p, pIdx) => {
              const eta = car.etas && car.etas[pIdx + 1] ? `<span class="tl-eta">${car.etas[pIdx + 1]}</span>` : '';
              return `<li><span>${pIdx + 1}. ${sharedEscape(p.label)}</span>${eta}</li>`;
            }).join('')}</ol>`;

        return `
          <div class="car-card" style="border-right:4px solid ${car.color}">
            <div class="car-card__head">
              <div>
                <div class="car-card__title">רכב ${idx + 1} · ${sharedEscape(car.driver.name)}</div>
                <div class="car-card__meta">${departTxt}${optimizer.formatDuration(car.totalDuration)} · ${optimizer.formatDistance(car.totalDistance)} · ${car.passengers.length}/${car.seats} מקומות</div>
                ${fuelHtml}
              </div>
            </div>
            ${stopsHtml}
            <div class="car-card__actions">
              <button type="button" class="btn-cta btn-compact" data-act="nav" data-idx="${idx}">נווט</button>
              <a class="btn-outline" href="${sharedEscape(gUrl)}" target="_blank" rel="noopener noreferrer">Maps</a>
              <a class="btn-outline" href="${sharedEscape(wUrl)}" target="_blank" rel="noopener noreferrer">Waze</a>
            </div>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('button[data-act="nav"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const car = res.cars[Number(btn.dataset.idx)];
        if (car && sharedStartNav) {
          sharedStartNav(car);
        }
      });
    });

    map.renderMultiCarRoutes(res.cars, res.destination);
  }

  async function runCarpoolSolve() {
    const going = (eventState.participants || []).filter((p) => p.going);
    const drivers = going.filter((p) => p.role === 'driver');
    const passengers = going.filter((p) => p.role === 'passenger');

    if (!eventState.destination) return sharedToast('בחר יעד משותף לאירוע', 'error');
    if (drivers.length === 0) return sharedToast('סמן לפחות משתתף אחד כ"מסיע"', 'error');

    const btn = $('solveCarpoolBtn');
    btn.disabled = true;
    btn.textContent = 'משבץ רכבים...';

    try {
      const settings = storage.getSettings();
      const res = await carpool.solveCarpool({
        drivers,
        passengers,
        destination: eventState.destination,
        arrivalTime: eventState.arrivalTime || '',
        avoidTolls: !!settings.avoidTolls,
        metric: settings.metric,
        tomtomApiKey: settings.tomtomMode === 'proxy' ? '' : (settings.tomtomApiKey || ''),
        tomtomProxyUrl: settings.tomtomMode === 'proxy' ? (settings.tomtomProxyUrl || '') : '',
      });
      lastCarpoolResult = res;
      renderCarpoolResult(res);
      sharedToast('השיבוץ והמסלולים מוכנים', 'success');
      $('carpoolResultsWrap').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      sharedToast(err.message || 'שגיאה בשיבוץ הרכבים', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'שבץ רכבים וחשב מסלולים';
    }
  }

  function loadDemoCarpool() {
    eventState = {
      title: 'ארוחת שישי בתל אביב',
      arrivalTime: '20:00',
      destination: {
        label: 'נמל תל אביב',
        address: 'נמל תל אביב, תל אביב',
        lat: 32.0968,
        lng: 34.7731,
      },
      participants: [
        { id: storage.generateId(), name: 'רועי (רכב)', location: { address: 'הרצל 120, רחובות', lat: 31.8948, lng: 34.8113 }, going: true, role: 'driver', seats: 3, color: '#1d4ed8' },
        { id: storage.generateId(), name: 'אלון (רכב)', location: { address: 'אחוזה 100, רעננה', lat: 32.1848, lng: 34.8713 }, going: true, role: 'driver', seats: 2, color: '#0f766e' },
        { id: storage.generateId(), name: 'נועה', location: { address: 'רוטשילד 50, ראשון לציון', lat: 31.9642, lng: 34.8044 }, going: true, role: 'passenger', seats: 3, color: '#7c3aed' },
        { id: storage.generateId(), name: 'דני', location: { address: 'סוקולוב 60, חולון', lat: 32.0158, lng: 34.7795 }, going: true, role: 'passenger', seats: 3, color: '#b45309' },
        { id: storage.generateId(), name: 'מאיה', location: { address: 'סוקולוב 40, הרצליה', lat: 32.1624, lng: 34.8447 }, going: true, role: 'passenger', seats: 3, color: '#be123c' },
        { id: storage.generateId(), name: 'עומר', location: { address: 'ביאליק 30, רמת גן', lat: 32.0823, lng: 34.8107 }, going: true, role: 'passenger', seats: 3, color: '#0369a1' },
      ],
    };
    persistEvent();
    renderParticipants();
    lastCarpoolResult = null;
    $('carpoolResultsWrap').hidden = true;
    sharedToast('נטענה דוגמה עם 2 רכבים ו-4 נוסעים');
  }

  function tryImportSharedLinks(text) {
    const grp = groups.parseGroupInviteText(text);
    if (grp) {
      if (confirm(`להצטרף לקבוצה "${grp.name}" (${grp.members.length} כתובות) ולהוסיף אותן למועדפים שלך?`)) {
        groups.createGroup(grp.name, grp.members);
        const existing = storage.getFriends();
        let added = 0;
        for (const m of grp.members) {
          const dup = existing.find((f) => f.name === m.name && Math.abs(f.lat - m.lat) < 0.0001 && Math.abs(f.lng - m.lng) < 0.0001);
          if (!dup) {
            storage.addFriend(m);
            added++;
          }
        }
        sharedRefreshFavorites();
        renderGroupsSection();
        sharedToast(`הצטרפת לקבוצה "${grp.name}" (${added} כתובות חדשות)`, 'success');
      }
      return true;
    }

    const ev = groups.parseEventShareText(text);
    if (ev) {
      if (confirm(`לטעון את האירוע המשותף "${ev.title}" (${ev.participants.length} משתתפים)?`)) {
        eventState = ev;
        persistEvent();
        renderParticipants();
        lastCarpoolResult = null;
        $('carpoolResultsWrap').hidden = true;
        sharedToast(`נטען האירוע "${ev.title}"`, 'success');
      }
      return true;
    }
    return false;
  }

  function openCreateGroupModal() {
    const modal = $('createGroupModal');
    const friends = storage.getFriends();
    $('newGroupNameInput').value = '';
    $('createGroupMembersList').innerHTML = friends.length === 0
      ? '<div class="empty-inline">הוסף קודם חברים או מקומות בטאב "מועדפים".</div>'
      : friends.map((f) => `
          <label class="group-member-pick">
            <input type="checkbox" value="${sharedEscape(f.id)}" checked />
            <span>${sharedEscape(f.name)}</span>
            <small>${f.category === 'place' ? 'מקום' : 'חבר'}</small>
          </label>
        `).join('');
    modal.hidden = false;
  }

  function init(helpers) {
    sharedToast = helpers.showToast;
    sharedStartNav = helpers.startCarNavigation;
    sharedEscape = helpers.escapeHtml;
    sharedSafeColor = helpers.safeColor;
    sharedAvatarInner = helpers.avatarInnerHtml;
    sharedRefreshFavorites = helpers.refreshFriendsState;

    // Bind event inputs
    const titleInput = $('sharedEventTitleInput');
    titleInput.addEventListener('input', (e) => {
      eventState.title = e.target.value;
      persistEvent();
    });
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('sharedDestInput').focus();
      }
    });
    $('sharedArrivalTimeInput').addEventListener('change', (e) => {
      eventState.arrivalTime = e.target.value;
      persistEvent();
    });

    // Autocomplete for event destination
    helpers.attachAutocomplete({
      inputEl: $('sharedDestInput'),
      listEl: $('sharedDestSuggestions'),
      onSelect: (pt) => {
        eventState.destination = { label: pt.label || pt.address, address: pt.address, lat: pt.lat, lng: pt.lng, photo: pt.photo || '' };
        $('sharedDestInput').value = pt.label && pt.label !== pt.address ? `${pt.label} — ${pt.address}` : pt.address;
        persistEvent();
      },
    });

    // Add participant autocomplete
    helpers.attachAutocomplete({
      inputEl: $('sharedAddParticipantInput'),
      listEl: $('sharedParticipantSuggestions'),
      onSelect: (pt) => {
        eventState.participants.push({
          id: storage.generateId(),
          name: pt.label || pt.address,
          location: { address: pt.address, lat: pt.lat, lng: pt.lng },
          going: true,
          role: 'passenger',
          seats: 3,
          photo: pt.photo || '',
          color: pt.color || storage.pickColor(eventState.participants.length),
        });
        $('sharedAddParticipantInput').value = '';
        persistEvent();
        renderParticipants();
        sharedToast(`${pt.label || pt.address} נוסף לאירוע`, 'success');
      },
    });

    $('loadDemoCarpoolBtn').addEventListener('click', loadDemoCarpool);
    $('solveCarpoolBtn').addEventListener('click', runCarpoolSolve);
    $('copyCarpoolLinkBtn').addEventListener('click', async () => {
      const url = groups.buildEventShareUrl(eventState);
      try {
        await navigator.clipboard.writeText(`*${eventState.title || 'נסיעה משותפת'}* — אשר הגעה וסמן אם אתה מסיע או נוסע:\n${url}`);
        sharedToast('קישור האירוע הועתק לשליחה ב-WhatsApp', 'success');
      } catch {
        sharedToast('לא ניתן להעתיק אוטומטית', 'error');
      }
    });

    // Groups modal
    $('createGroupBtn').addEventListener('click', openCreateGroupModal);
    $('closeCreateGroupModalBtn').addEventListener('click', () => ($('createGroupModal').hidden = true));
    $('createGroupModal').addEventListener('click', (e) => {
      if (e.target === $('createGroupModal')) $('createGroupModal').hidden = true;
    });
    $('saveNewGroupBtn').addEventListener('click', () => {
      const name = $('newGroupNameInput').value.trim();
      if (!name) return sharedToast('הזן שם לקבוצה', 'error');
      const checkedIds = Array.from($('createGroupMembersList').querySelectorAll('input:checked')).map((i) => i.value);
      const selected = storage.getFriends().filter((f) => checkedIds.includes(f.id));
      groups.createGroup(name, selected);
      $('createGroupModal').hidden = true;
      renderGroupsSection();
      sharedToast(`הקבוצה "${name}" נוצרה`, 'success');
    });

    // Live cars controls
    $('liveMyNameInput').value = localStorage.getItem('route_opt_my_car_name') || '';
    $('toggleWatchCarsBtn').addEventListener('click', () => {
      if (isWatchingCars) stopWatchingCars();
      else startWatchingCars();
    });
    $('shareMyLiveCarToggle').addEventListener('change', (e) => {
      setMyLiveSharing(e.target.checked);
    });
    window.addEventListener('beforeunload', () => {
      if (liveWatchId !== null) setMyLiveSharing(false);
    });

    // Check URL hash (#group=... or #event=...) on launch
    const hash = window.location.hash || '';
    if (hash.includes('#group=') || hash.includes('#event=')) {
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
      setTimeout(() => {
        if (tryImportSharedLinks(hash)) {
          helpers.switchTab('shared');
        }
      }, 450);
    }

    renderGroupsSection();
    renderParticipants();
  }

  app.sharedUi = {
    init,
    renderGroupsSection,
    renderParticipants,
    tryImportSharedLinks,
    rerenderResult: () => {
      if (lastCarpoolResult) renderCarpoolResult(lastCarpoolResult);
    },
  };
})(window.RouteApp);
