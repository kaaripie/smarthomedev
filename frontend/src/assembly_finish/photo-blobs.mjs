// Хранилище бинарей фото упаковки на стороне демо-сервера ЛК (эмулятор бекенда в браузере).
// UI сюда не обращается: только через методы API stagePackingPhoto / getPackingPhoto.
// В рабочем режиме ту же роль выполняет объектное хранилище бекенда ЛК (см. http-files.mjs).

const DB = 'lk-assembly-finish-photos';
const STORE = 'photos';

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || Error('Хранилище фото недоступно'));
  });
}

export function createIdbPhotoBlobs(idb = globalThis.indexedDB) {
  let db = null;
  async function open() {
    if (!idb) throw Error('Хранилище фото недоступно в этом браузере');
    if (!db) {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      db = await request(req);
    }
    return db;
  }
  async function run(mode, fn) {
    const store = (await open()).transaction(STORE, mode).objectStore(STORE);
    return request(fn(store));
  }
  return {
    put: (key, value) => run('readwrite', (s) => s.put(value, key)).then(() => key),
    get: (key) => run('readonly', (s) => s.get(key)).then((item) => item || null),
    remove: (key) => run('readwrite', (s) => s.delete(key)),
    keys: () => run('readonly', (s) => s.getAllKeys()),
  };
}

/** Для тестов и браузеров без IndexedDB: бинарь живёт до перезагрузки страницы. */
export function createMemoryPhotoBlobs() {
  const map = new Map();
  return {
    async put(key, value) {
      map.set(key, value);
      return key;
    },
    get: async (key) => map.get(key) || null,
    remove: async (key) => void map.delete(key),
    keys: async () => [...map.keys()],
    size: () => map.size,
  };
}

export const defaultPhotoBlobs = () =>
  globalThis.indexedDB ? createIdbPhotoBlobs() : createMemoryPhotoBlobs();
