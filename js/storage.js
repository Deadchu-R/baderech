/* Storage module for saved friends/addresses, recent routes, and settings */
window.RouteApp = window.RouteApp || {};

(function (app) {
  const KEYS = {
    FRIENDS: 'route_opt_friends_v1',
    HISTORY: 'route_opt_history_v1',
    SETTINGS: 'route_opt_settings_v1',
  };

  const AVATAR_COLORS = [
    '#1f2937', '#1d4ed8', '#0f766e', '#7c3aed',
    '#b45309', '#be123c', '#0369a1', '#15803d',
  ];

  const DEFAULT_SETTINGS = {
    metric: 'duration', // 'duration' | 'distance'
    mapLayer: 'osm', // 'osm' | 'streets' | 'dark' | 'satellite'
    showOriginal: true,
    showTraffic: false,
    avoidTolls: false,
    fuelCalcEnabled: false,
    fuelKmPerLiter: 12,
    fuelPricePerLiter: 7.2,
    fuelIncludeDriver: true,
    departureTime: '',
    tomtomMode: 'key', // 'key' | 'proxy'
    tomtomApiKey: '',
    tomtomProxyUrl: '',
  };

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function generateId() {
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function pickColor(index) {
    return AVATAR_COLORS[index % AVATAR_COLORS.length];
  }

  function getFriends() {
    const list = safeParse(localStorage.getItem(KEYS.FRIENDS), []);
    return Array.isArray(list) ? list : [];
  }

  function saveFriends(list) {
    localStorage.setItem(KEYS.FRIENDS, JSON.stringify(list));
  }

  function isSafePhotoDataUrl(value) {
    if (typeof value !== 'string' || !value || value.length > 60000) return false;
    return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
  }

  function isSafeCategory(value) {
    return value === 'place' ? 'place' : 'friend';
  }

  function addFriend(friendData) {
    const list = getFriends();
    const item = {
      id: generateId(),
      category: isSafeCategory(friendData.category),
      name: (friendData.name || '').trim(),
      address: (friendData.address || '').trim(),
      lat: Number(friendData.lat),
      lng: Number(friendData.lng),
      phone: (friendData.phone || '').trim(),
      note: (friendData.note || '').trim(),
      emoji: friendData.emoji || '',
      color: friendData.color || pickColor(list.length),
      photo: isSafePhotoDataUrl(friendData.photo) ? friendData.photo : '',
      createdAt: Date.now(),
    };
    list.unshift(item);
    saveFriends(list);
    return item;
  }

  function updateFriend(id, updates) {
    const list = getFriends();
    const idx = list.findIndex((f) => f.id === id);
    if (idx === -1) return null;
    const nextPhoto = updates.photo !== undefined
      ? (isSafePhotoDataUrl(updates.photo) ? updates.photo : '')
      : (list[idx].photo || '');
    const nextCategory = updates.category !== undefined
      ? isSafeCategory(updates.category)
      : isSafeCategory(list[idx].category);
    list[idx] = {
      ...list[idx],
      ...updates,
      id,
      category: nextCategory,
      lat: updates.lat !== undefined ? Number(updates.lat) : list[idx].lat,
      lng: updates.lng !== undefined ? Number(updates.lng) : list[idx].lng,
      photo: nextPhoto,
      updatedAt: Date.now(),
    };
    saveFriends(list);
    return list[idx];
  }

  function deleteFriend(id) {
    const list = getFriends().filter((f) => f.id !== id);
    saveFriends(list);
    return list;
  }

  function exportFriendsJson() {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        friends: getFriends(),
      },
      null,
      2
    );
  }

  function importFriendsJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const incoming = Array.isArray(parsed) ? parsed : parsed.friends;
    if (!Array.isArray(incoming)) {
      throw new Error('פורמט קובץ לא תקין');
    }

    const existing = getFriends();
    let added = 0;

    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object') continue;
      const lat = Number(raw.lat);
      const lng = Number(raw.lng);
      const name = String(raw.name || '').trim().slice(0, 80);
      const address = String(raw.address || '').trim().slice(0, 180);
      if (
        !name ||
        !Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180
      ) continue;

      const rawColor = String(raw.color || '').trim();
      const validColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : pickColor(existing.length);

      const duplicate = existing.find(
        (f) =>
          f.name === name &&
          Math.abs(f.lat - lat) < 0.0001 &&
          Math.abs(f.lng - lng) < 0.0001
      );
      if (duplicate) continue;

      existing.push({
        id: generateId(),
        category: isSafeCategory(raw.category),
        name,
        address: address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        lat,
        lng,
        phone: String(raw.phone || '').trim().slice(0, 32),
        note: String(raw.note || '').trim().slice(0, 180),
        emoji: '',
        color: validColor,
        photo: isSafePhotoDataUrl(raw.photo) ? raw.photo : '',
        createdAt: Date.now(),
      });
      added++;
    }

    saveFriends(existing);
    return { added, total: existing.length };
  }

  function getHistory() {
    const list = safeParse(localStorage.getItem(KEYS.HISTORY), []);
    return Array.isArray(list) ? list : [];
  }

  function addHistory(entry) {
    const list = getHistory();
    const record = {
      id: generateId(),
      savedAt: Date.now(),
      ...entry,
    };
    const next = [record, ...list].slice(0, 12);
    localStorage.setItem(KEYS.HISTORY, JSON.stringify(next));
    return record;
  }

  function deleteHistory(id) {
    const next = getHistory().filter((item) => item.id !== id);
    localStorage.setItem(KEYS.HISTORY, JSON.stringify(next));
    return next;
  }

  function getSettings() {
    return {
      ...DEFAULT_SETTINGS,
      ...safeParse(localStorage.getItem(KEYS.SETTINGS), {}),
    };
  }

  function saveSettings(partial) {
    const next = { ...getSettings(), ...partial };
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(next));
    return next;
  }

  app.storage = {
    AVATAR_COLORS,
    generateId,
    pickColor,
    isSafeCategory,
    isSafePhotoDataUrl,
    getFriends,
    addFriend,
    updateFriend,
    deleteFriend,
    exportFriendsJson,
    importFriendsJson,
    getHistory,
    addHistory,
    deleteHistory,
    getSettings,
    saveSettings,
  };
})(window.RouteApp);
