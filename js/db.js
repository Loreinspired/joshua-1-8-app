/* Lightweight IndexedDB wrapper for offline persistence on Redmi A3 */
const AppDB = (() => {
  const DB_NAME = 'joshua18_db';
  const DB_VER = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('daily_logs')) db.createObjectStore('daily_logs', { keyPath: 'date' });
        if (!db.objectStoreNames.contains('journals')) db.createObjectStore('journals', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('castles')) db.createObjectStore('castles', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('media_blobs')) db.createObjectStore('media_blobs', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const os = t.objectStore(store);
      const out = fn(os);
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }

  async function getKV(key, fallback = null) {
    const val = await tx('kv', 'readonly', (s) => s.get(key));
    return val === undefined ? fallback : val;
  }

  async function setKV(key, value) {
    return tx('kv', 'readwrite', (s) => s.put(value, key));
  }

  async function getLog(date) {
    const row = await tx('daily_logs', 'readonly', (s) => s.get(date));
    return row || {
      date,
      tonguesMins: 0,
      tonguesResets: 0,
      wordMins: 0,
      gymDone: false,
      craftDone: false,
      sleepHrs: 0,
      doneBlocks: []
    };
  }

  async function saveLog(log) {
    return tx('daily_logs', 'readwrite', (s) => s.put(log));
  }

  async function allFrom(store) {
    return tx(store, 'readonly', (s) => s.getAll());
  }

  async function put(store, item) {
    return tx(store, 'readwrite', (s) => s.put(item));
  }

  async function del(store, key) {
    return tx(store, 'readwrite', (s) => s.delete(key));
  }

  async function getMedia(id) {
    return tx('media_blobs', 'readonly', (s) => s.get(id));
  }

  async function saveMedia(record) {
    return tx('media_blobs', 'readwrite', (s) => s.put(record));
  }

  async function exportJSON() {
    const [daily_logs, journals, castles, theme, prayCfg, bookProgress, pinnedConf] = await Promise.all([
      allFrom('daily_logs'),
      allFrom('journals'),
      allFrom('castles'),
      getKV('theme', 'dark'),
      getKV('prayCfg', null),
      getKV('bookProgress', {}),
      getKV('pinnedConf', '')
    ]);
    return {
      app: 'Joshua 1:8 Command',
      exportedAt: new Date().toISOString(),
      daily_logs,
      journals,
      castles,
      kv: { theme, prayCfg, bookProgress, pinnedConf }
    };
  }

  async function importJSON(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid backup file');
    if (Array.isArray(payload.daily_logs)) {
      for (const r of payload.daily_logs) await saveLog(r);
    }
    if (Array.isArray(payload.journals)) {
      for (const j of payload.journals) await put('journals', j);
    }
    if (Array.isArray(payload.castles)) {
      for (const c of payload.castles) await put('castles', c);
    }
    if (payload.kv) {
      for (const [k, v] of Object.entries(payload.kv)) {
        if (v !== null && v !== undefined) await setKV(k, v);
      }
    }
  }

  return {
    getKV,
    setKV,
    getLog,
    saveLog,
    allFrom,
    put,
    del,
    getMedia,
    saveMedia,
    exportJSON,
    importJSON
  };
})();
