window.FocusDB = (() => {
  const DB_NAME = 'FocusOS_DB';
  const DB_VERSION = 1;
  let db = null;

  const DEFAULT_SETTINGS = {
    dayResetHour: 5,
    monochrome: false,
    keepAwake: true,
    pomoWorkMin: 50,
    pomoBreakMin: 10,
    breakMinSec: 30,
    breakTags: ['#meals', '#bathroom', '#rest', '#other'],
    activeSubjectId: 'subj_physics',
    lastSessionEnd: null
  };

  const DEFAULT_SUBJECTS = [
    { id: 'subj_physics', name: 'Physics', color: '#E84A7F' },
    { id: 'subj_bio', name: 'Bio', color: '#4CAF70' },
    { id: 'subj_orgchem', name: 'Org Chem', color: '#5C8DF6' }
  ];

  function open() {
    return new Promise((resolve, reject) => {
      if (db) return resolve(db);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('events')) {
          d.createObjectStore('events', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('subjects')) {
          d.createObjectStore('subjects', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('sessions')) {
          const s = d.createObjectStore('sessions', { keyPath: 'id' });
          s.createIndex('startTime', 'startTime');
        }
        if (!d.objectStoreNames.contains('breaks')) {
          const b = d.createObjectStore('breaks', { keyPath: 'id' });
          b.createIndex('startTime', 'startTime');
        }
        if (!d.objectStoreNames.contains('meta')) {
          d.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = async () => {
        db = req.result;
        await seedIfNeeded();
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(storeName, mode = 'readonly') {
    return db.transaction(storeName, mode).objectStore(storeName);
  }

  function getAll(storeName) {
    return new Promise((resolve, reject) => {
      const req = tx(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function put(storeName, obj) {
    return new Promise((resolve, reject) => {
      const req = tx(storeName, 'readwrite').put(obj);
      req.onsuccess = () => resolve(obj);
      req.onerror = () => reject(req.error);
    });
  }

  function del(storeName, key) {
    return new Promise((resolve, reject) => {
      const req = tx(storeName, 'readwrite').delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function clearStore(storeName) {
    return new Promise((resolve, reject) => {
      const req = tx(storeName, 'readwrite').clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async function getSettings() {
    const rows = await getAll('meta');
    const found = rows.find((r) => r.key === 'settings');
    return { ...DEFAULT_SETTINGS, ...(found ? found.value : {}) };
  }

  async function saveSettings(settings) {
    await put('meta', { key: 'settings', value: settings });
    return settings;
  }

  async function seedIfNeeded() {
    const subjects = await getAll('subjects');
    if (subjects.length === 0) {
      for (const s of DEFAULT_SUBJECTS) {
        await put('subjects', s);
      }
    }
    const rows = await getAll('meta');
    if (!rows.find((r) => r.key === 'settings')) {
      await put('meta', { key: 'settings', value: DEFAULT_SETTINGS });
    }
  }

  // Computes logical study date ('YYYY-MM-DD') honoring custom dayResetHour
  function getStudyDateKey(timestampMs, resetHour) {
    const shifted = new Date(timestampMs - resetHour * 3600 * 1000);
    const y = shifted.getFullYear();
    const m = String(shifted.getMonth() + 1).padStart(2, '0');
    const d = String(shifted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async function exportAll() {
    const [events, subjects, sessions, breaks, settings] = await Promise.all([
      getAll('events'),
      getAll('subjects'),
      getAll('sessions'),
      getAll('breaks'),
      getSettings()
    ]);
    return { version: 1, exportedAt: Date.now(), settings, subjects, events, sessions, breaks };
  }

  async function importAll(payload) {
    if (!payload || !Array.isArray(payload.subjects)) {
      throw new Error('Invalid backup file');
    }
    for (const store of ['events', 'subjects', 'sessions', 'breaks']) {
      await clearStore(store);
    }
    for (const s of payload.subjects) await put('subjects', s);
    for (const ev of payload.events || []) await put('events', ev);
    for (const ses of payload.sessions || []) await put('sessions', ses);
    for (const br of payload.breaks || []) await put('breaks', br);
    if (payload.settings) {
      await saveSettings({ ...DEFAULT_SETTINGS, ...payload.settings });
    }
  }

  return {
    open,
    getAll,
    put,
    del,
    getSettings,
    saveSettings,
    getStudyDateKey,
    exportAll,
    importAll
  };
})();
