// Збереження: localStorage на пристрої + Telegram CloudStorage (синхронізація між пристроями).

const tg = window.Telegram?.WebApp;
const cloud = tg?.isVersionAtLeast?.('6.9') && tg.initData ? tg.CloudStorage : null;
const MAX_CLOUD = 4096;

export function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export function save(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch { /* приватний режим або переповнено */ }
}

const call = (fn, ...args) => new Promise((resolve) => {
  try {
    cloud[fn](...args, (err, res) => resolve(err ? null : res));
  } catch {
    resolve(null);
  }
});

function cloudSet(key, value) {
  const s = JSON.stringify(value);
  if (!cloud || s.length > MAX_CLOUD) return;
  call('setItem', key, s);
}

function cloudRemove(key) {
  if (cloud) call('removeItem', key);
}

// ---------- Історія ----------

const hKey = (id) => `h_${id}`;

export function loadHistory() {
  return load('cc_history', []);
}

function saveHistoryLocal(list) {
  save('cc_history', list);
}

export function addHistory(list, item) {
  const next = [item, ...list];
  saveHistoryLocal(next);
  cloudSet(hKey(item.id), item);
  return next;
}

export function removeHistory(list, id) {
  const next = list.filter((x) => x.id !== id);
  saveHistoryLocal(next);
  cloudRemove(hKey(id));
  return next;
}

export function restoreHistory(list, item) {
  return addHistory(list, item).sort((a, b) => b.createdAt - a.createdAt);
}

/** Об'єднує історію з хмарою Telegram. Повертає новий список або null, якщо хмари немає. */
export async function syncHistory(local) {
  if (!cloud) return null;
  const keys = (await call('getKeys')) ?? [];
  const hKeys = keys.filter((k) => k.startsWith('h_'));
  const remote = hKeys.length ? ((await call('getItems', hKeys)) ?? {}) : {};
  const byId = new Map();
  for (const v of Object.values(remote)) {
    try {
      const item = JSON.parse(v);
      if (item?.id) byId.set(item.id, item);
    } catch { /* пошкоджений запис */ }
  }
  for (const item of local) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
      cloudSet(hKey(item.id), item);
    }
  }
  const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
  saveHistoryLocal(merged);
  return merged;
}

// ---------- Налаштування (валюта, профіль компанії) ----------

export function loadSettings(defaults) {
  return { ...defaults, ...load('cc_settings', {}) };
}

export function saveSettings(s) {
  save('cc_settings', s);
  cloudSet('settings', s);
}

export async function syncSettings(local) {
  if (!cloud) return null;
  const v = await call('getItem', 'settings');
  if (!v) {
    cloudSet('settings', local);
    return null;
  }
  try {
    const remote = JSON.parse(v);
    const merged = { ...local, ...remote };
    save('cc_settings', merged);
    return merged;
  } catch {
    return null;
  }
}

// ---------- Логотип (лише на пристрої: завеликий для хмари) ----------

export const loadLogo = () => load('cc_logo', null);
export const saveLogo = (dataUrl) => save('cc_logo', dataUrl);
export const removeLogo = () => localStorage.removeItem('cc_logo');

export const hasCloud = () => !!cloud;
