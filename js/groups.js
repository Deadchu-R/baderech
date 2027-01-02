/* Shared Groups & Shared Events Storage + Compact Share Links (#group=... / #event=...) */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const { storage } = app;
  const KEYS = {
    GROUPS: 'route_opt_groups_v1',
    ACTIVE_EVENT: 'route_opt_shared_event_v1',
  };

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function getGroups() {
    const list = safeParse(localStorage.getItem(KEYS.GROUPS), []);
    return Array.isArray(list) ? list : [];
  }

  function saveGroups(list) {
    localStorage.setItem(KEYS.GROUPS, JSON.stringify(list));
  }

  function createGroup(name, members = []) {
    const list = getGroups();
    const group = {
      id: storage.generateId(),
      name: String(name || '').trim().slice(0, 60) || 'קבוצה חדשה',
      members: members.map((m) => sanitizeMember(m)).filter(Boolean),
      createdAt: Date.now(),
    };
    list.unshift(group);
    saveGroups(list);
    return group;
  }

  function updateGroup(id, updates) {
    const list = getGroups();
    const idx = list.findIndex((g) => g.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...updates, id };
    saveGroups(list);
    return list[idx];
  }

  function deleteGroup(id) {
    saveGroups(getGroups().filter((g) => g.id !== id));
  }

  function sanitizeMember(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    const name = String(raw.name || '').trim().slice(0, 60);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return null;
    }
    return {
      id: raw.id || storage.generateId(),
      category: storage.isSafeCategory(raw.category),
      name,
      address: String(raw.address || '').trim().slice(0, 160),
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      color: /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : storage.pickColor(0),
      phone: String(raw.phone || '').trim().slice(0, 32),
      note: String(raw.note || '').trim().slice(0, 160),
    };
  }

  function getActiveEvent() {
    return safeParse(localStorage.getItem(KEYS.ACTIVE_EVENT), {
      title: '',
      arrivalTime: '',
      destination: null,
      participants: [],
    });
  }

  function saveActiveEvent(ev) {
    try {
      localStorage.setItem(KEYS.ACTIVE_EVENT, JSON.stringify(ev));
    } catch {}
  }

  /* Compact UTF-8 safe base64url encoding for #group= / #event= URL fragments (never hits server logs!) */
  function encodePayload(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodePayload(b64url) {
    const padLen = (4 - (b64url.length % 4)) % 4;
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function buildGroupInviteUrl(group) {
    // Strip photos from URL link to keep WhatsApp links compact and fast
    const compact = {
      n: group.name,
      m: (group.members || []).map((m) => ({
        c: m.category === 'place' ? 'p' : 'f',
        n: m.name,
        a: m.address,
        lt: Number(m.lat.toFixed(5)),
        ln: Number(m.lng.toFixed(5)),
        cl: m.color,
        ph: m.phone || undefined,
        nt: m.note || undefined,
      })),
    };
    return `https://www.roeetal.com/baderech/#group=${encodePayload(compact)}`;
  }

  function parseGroupInviteText(text) {
    const match = String(text || '').match(/#group=([A-Za-z0-9\-_]+)/);
    if (!match) return null;
    try {
      const data = decodePayload(match[1]);
      if (!data || !Array.isArray(data.m)) return null;
      const members = data.m
        .map((m) =>
          sanitizeMember({
            category: m.c === 'p' ? 'place' : 'friend',
            name: m.n,
            address: m.a,
            lat: m.lt,
            lng: m.ln,
            color: m.cl,
            phone: m.ph,
            note: m.nt,
          })
        )
        .filter(Boolean);
      return { name: String(data.n || 'קבוצה משותפת').slice(0, 60), members };
    } catch {
      return null;
    }
  }

  function buildEventShareUrl(ev) {
    const compact = {
      id: ev.roomId || undefined,
      t: ev.title || 'נסיעה משותפת',
      at: ev.arrivalTime || '',
      d: ev.destination
        ? {
            n: ev.destination.label || ev.destination.address,
            a: ev.destination.address,
            lt: Number(ev.destination.lat.toFixed(5)),
            ln: Number(ev.destination.lng.toFixed(5)),
          }
        : null,
      p: (ev.participants || []).map((p) => ({
        n: p.name,
        a: p.location.address,
        lt: Number(p.location.lat.toFixed(5)),
        ln: Number(p.location.lng.toFixed(5)),
        g: p.going ? 1 : 0,
        r: p.role === 'driver' ? 'd' : 'p',
        s: Math.max(0, Math.min(8, Number(p.seats) || 0)),
      })),
    };
    return `https://www.roeetal.com/baderech/#event=${encodePayload(compact)}`;
  }

  function parseEventShareText(text) {
    const match = String(text || '').match(/#event=([A-Za-z0-9\-_]+)/);
    if (!match) return null;
    try {
      const data = decodePayload(match[1]);
      if (!data || typeof data !== 'object') return null;
      const dest = data.d && Number.isFinite(Number(data.d.lt)) && Number.isFinite(Number(data.d.ln))
        ? {
            label: String(data.d.n || '').slice(0, 80),
            address: String(data.d.a || '').slice(0, 160),
            lat: Number(data.d.lt),
            lng: Number(data.d.ln),
          }
        : null;
      const participants = Array.isArray(data.p)
        ? data.p
            .map((p) => {
              const lat = Number(p.lt);
              const lng = Number(p.ln);
              const name = String(p.n || '').trim().slice(0, 60);
              if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
              return {
                id: storage.generateId(),
                name,
                location: { address: String(p.a || '').slice(0, 160), lat, lng },
                going: p.g !== 0,
                role: p.r === 'd' ? 'driver' : 'passenger',
                seats: Math.max(0, Math.min(8, Number(p.s) || 0)),
                photo: '',
              };
            })
            .filter(Boolean)
        : [];
      return {
        roomId: /^[a-zA-Z0-9_-]{8,64}$/.test(String(data.id || '')) ? data.id : undefined,
        title: String(data.t || 'נסיעה משותפת').slice(0, 60),
        arrivalTime: /^\d{2}:\d{2}$/.test(String(data.at || '')) ? data.at : '',
        destination: dest,
        participants,
      };
    } catch {
      return null;
    }
  }

  app.groups = {
    getGroups,
    saveGroups,
    createGroup,
    updateGroup,
    deleteGroup,
    sanitizeMember,
    getActiveEvent,
    saveActiveEvent,
    buildGroupInviteUrl,
    parseGroupInviteText,
    buildEventShareUrl,
    parseEventShareText,
  };
})(window.RouteApp);
