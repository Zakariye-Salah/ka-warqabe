const DB_NAME = 'kw-finance-offline';
const STORE_NAME = 'snapshots';
const VERSION = 1;

function openDatabase() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('IndexedDB unavailable'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open offline storage'));
  });
}

async function idbRequest(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    let request;
    try { request = action(store); } catch (error) { reject(error); return; }
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Offline storage request failed'));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

export async function saveOfflineSnapshot(uid, data, syncedAt = Date.now()) {
  const snapshot = { uid: String(uid), data, syncedAt: Number(syncedAt) || Date.now() };
  try {
    await idbRequest('readwrite', (store) => store.put(snapshot));
  } catch (error) {
    try { localStorage.setItem(`kw-offline:${uid}`, JSON.stringify(snapshot)); }
    catch (storageError) { console.warn('[Offline] Unable to store a local snapshot.', storageError || error); }
  }
  return snapshot;
}

export async function readOfflineSnapshot(uid, maxAgeMs = 12 * 60 * 1000) {
  let snapshot = null;
  try { snapshot = await idbRequest('readonly', (store) => store.get(String(uid))); }
  catch { snapshot = null; }
  if (!snapshot) {
    try { snapshot = JSON.parse(localStorage.getItem(`kw-offline:${uid}`) || 'null'); }
    catch { snapshot = null; }
  }
  if (!snapshot || snapshot.uid !== String(uid) || !snapshot.data || !Number.isFinite(Number(snapshot.syncedAt))) return null;
  if (Date.now() - Number(snapshot.syncedAt) > maxAgeMs) {
    await clearOfflineSnapshot(uid);
    return null;
  }
  return { ...snapshot, syncedAt: Number(snapshot.syncedAt) };
}

export async function clearOfflineSnapshot(uid) {
  try { await idbRequest('readwrite', (store) => store.delete(String(uid))); } catch { /* local fallback below */ }
  try { localStorage.removeItem(`kw-offline:${uid}`); } catch { /* storage may be disabled */ }
}
