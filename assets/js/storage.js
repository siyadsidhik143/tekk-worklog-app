/**
 * storage.js — persistence adapter.
 *
 * Exposes a small async, promise-based API over IndexedDB. If IndexedDB is
 * unavailable or fails to open (private mode, corrupted profile, blocked
 * storage) it transparently falls back to an in-memory adapter and flags
 * `storage.isFallback` so the UI can warn the user.
 *
 * To move to a backend later, replace this adapter with one that calls a REST
 * API — the service layer (data.js) only uses the methods returned below.
 *
 * LocalStorage is used ONLY for lightweight preferences (theme, last project,
 * sidebar state) via getPref/setPref.
 */
OWT.storage = (() => {
  const DB_NAME = 'office-work-tracker';
  // v2 (Project Documents): documents, documentBlobs, documentThumbs, documentFolders, documentCategories.
  const DB_VERSION = 2;

  /** store name → index definitions */
  const SCHEMA = {
    projects: [['status', 'status']],
    workLogs: [['projectId', 'projectId'], ['date', 'date'], ['taskId', 'taskId']],
    tasks: [['projectId', 'projectId'], ['ticketId', 'ticketId']],
    taskHistory: [['projectId', 'projectId'], ['taskId', 'taskId']],
    notes: [['projectId', 'projectId']],
    credentials: [['projectId', 'projectId']],
    releases: [['projectId', 'projectId'], ['taskId', 'taskId']],
    attendance: [['date', 'date']],
    activity: [['projectId', 'projectId']],
    documents: [['projectId', 'projectId'], ['folderId', 'folderId']],   // document metadata only
    documentBlobs: [],      // original file contents { id, blob } — never modified after upload
    documentThumbs: [],     // small image thumbnails { id, blob }
    documentFolders: [['projectId', 'projectId']],
    documentCategories: [], // custom categories, shared by all projects
    secrets: [],   // encrypted credential secrets only — never exported
    meta: [],      // app flags (seeded, vault config)
  };
  const STORE_NAMES = Object.keys(SCHEMA);

  let db = null;
  let fallback = false;
  let fallbackReason = '';
  const mem = {}; // in-memory fallback

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window) || !window.indexedDB) return reject(new Error('IndexedDB not supported'));
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { return reject(e); }
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const name of STORE_NAMES) {
          const store = d.objectStoreNames.contains(name)
            ? req.transaction.objectStore(name)
            : d.createObjectStore(name, { keyPath: 'id' });
          for (const [idx, path] of SCHEMA[name]) {
            if (!store.indexNames.contains(idx)) store.createIndex(idx, path, { unique: false });
          }
        }
      };
      req.onsuccess = () => {
        const d = req.result;
        // Another tab is upgrading the database: release it and ask this tab to reload.
        d.onversionchange = () => { d.close(); window.dispatchEvent(new CustomEvent('owt:db-closed')); };
        resolve(d);
      };
      req.onerror = () => reject(req.error || new Error('Could not open database'));
      // An older tab still holds the database open. Keep waiting (it is asked to close),
      // and tell the user instead of silently falling back to memory-only storage.
      req.onblocked = () => {
        const el = document.querySelector('.boot-loader p');
        if (el) el.textContent = 'Updating the database… close other Work Tracker tabs to continue.';
      };
    });
  }

  async function init() {
    try {
      db = await openDb();
      // Sanity check: every expected store exists (detects a damaged database).
      const missing = STORE_NAMES.filter((n) => !db.objectStoreNames.contains(n));
      if (missing.length) throw new Error('Database is missing stores: ' + missing.join(', '));
    } catch (err) {
      fallback = true;
      fallbackReason = (err && err.message) || 'Unknown storage error';
      db = null;
      STORE_NAMES.forEach((n) => { mem[n] = new Map(); });
      console.warn('[storage] IndexedDB unavailable, using in-memory storage:', fallbackReason);
    }
  }

  function tx(store, mode = 'readonly') {
    if (!SCHEMA[store]) throw new Error(`Unknown store "${store}"`);
    return db.transaction(store, mode).objectStore(store);
  }

  // structuredClone keeps Blob values intact (JSON would turn them into {}).
  const copy = (v) => (v == null ? v : (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v))));

  async function getAll(store) {
    if (fallback) return [...mem[store].values()].map(copy);
    return reqToPromise(tx(store).getAll());
  }

  async function getAllByIndex(store, index, value) {
    if (fallback) return [...mem[store].values()].filter((r) => r[index] === value).map(copy);
    if (value == null) return [];
    return reqToPromise(tx(store).index(index).getAll(IDBKeyRange.only(value)));
  }

  async function get(store, id) {
    if (id == null) return null;
    if (fallback) return copy(mem[store].get(id)) || null;
    return (await reqToPromise(tx(store).get(id))) || null;
  }

  async function put(store, record) {
    if (!record || !record.id) throw new Error('Record must have an id');
    if (fallback) { mem[store].set(record.id, copy(record)); return record; }
    await reqToPromise(tx(store, 'readwrite').put(record));
    return record;
  }

  async function bulkPut(store, records) {
    if (!records.length) return;
    if (fallback) { records.forEach((r) => mem[store].set(r.id, copy(r))); return; }
    await new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      records.forEach((r) => s.put(r));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction aborted'));
    });
  }

  async function remove(store, id) {
    if (fallback) { mem[store].delete(id); return; }
    await reqToPromise(tx(store, 'readwrite').delete(id));
  }

  async function removeByIndex(store, index, value) {
    const rows = await getAllByIndex(store, index, value);
    if (fallback) { rows.forEach((r) => mem[store].delete(r.id)); return rows.length; }
    if (!rows.length) return 0;
    await new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      rows.forEach((r) => s.delete(r.id));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
    return rows.length;
  }

  async function count(store, index, value) {
    if (fallback) {
      const all = [...mem[store].values()];
      return index ? all.filter((r) => r[index] === value).length : all.length;
    }
    const s = tx(store);
    return reqToPromise(index ? s.index(index).count(IDBKeyRange.only(value)) : s.count());
  }

  async function clear(store) {
    if (fallback) { mem[store].clear(); return; }
    await reqToPromise(tx(store, 'readwrite').clear());
  }

  async function clearAll() {
    for (const n of STORE_NAMES) await clear(n);
  }

  /* ---------- Preferences (LocalStorage, lightweight only) ---------- */
  const PREF_PREFIX = 'owt.';
  function getPref(key, def = null) {
    try {
      const raw = localStorage.getItem(PREF_PREFIX + key);
      return raw == null ? def : JSON.parse(raw);
    } catch (e) { return def; }
  }
  function setPref(key, value) {
    try {
      if (value == null) localStorage.removeItem(PREF_PREFIX + key);
      else localStorage.setItem(PREF_PREFIX + key, JSON.stringify(value));
    } catch (e) { /* storage full or blocked — preferences are optional */ }
  }
  function clearPrefs() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(PREF_PREFIX)).forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  }

  return {
    init, getAll, getAllByIndex, get, put, bulkPut, remove, removeByIndex, count, clear, clearAll,
    getPref, setPref, clearPrefs, STORE_NAMES,
    get isFallback() { return fallback; },
    get fallbackReason() { return fallbackReason; },
  };
})();
