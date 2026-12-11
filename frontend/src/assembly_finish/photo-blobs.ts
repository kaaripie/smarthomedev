// Хранилище бинарей фото упаковки на стороне демо-сервера ЛК (эмулятор бекенда в браузере).
// UI сюда не обращается: только через методы API stagePackingPhoto / getPackingPhoto.
// В рабочем режиме ту же роль выполняет объектное хранилище бекенда ЛК (см. http-files.ts).

/** Хранилище бинарей фото: ключ — ссылка (uploadId), значение — запись загрузки. */
export interface PhotoBlobs {
  put(key: string, value: unknown): Promise<string>;
  get(key: string): Promise<unknown>;
  remove(key: string): Promise<unknown>;
  keys(): Promise<unknown[]>;
}

const DB = 'lk-assembly-finish-photos';
const STORE = 'photos';

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || Error('Хранилище фото недоступно'));
  });
}

export function createIdbPhotoBlobs(
  idb: IDBFactory | undefined = globalThis.indexedDB,
): PhotoBlobs {
  let db: IDBDatabase | null = null;
  async function open() {
    if (!idb) throw Error('Хранилище фото недоступно в этом браузере');
    if (!db) {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      db = await request(req);
    }
    return db;
  }
  async function run(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest) {
    const store = (await open()).transaction(STORE, mode).objectStore(STORE);
    return request(fn(store));
  }
  return {
    put: (key: string, value: unknown) =>
      run('readwrite', (s) => s.put(value, key)).then(() => key),
    get: (key: string) => run('readonly', (s) => s.get(key)).then((item) => item || null),
    remove: (key: string) => run('readwrite', (s) => s.delete(key)),
    keys: () => run('readonly', (s) => s.getAllKeys()),
  };
}

/** Для тестов и браузеров без IndexedDB: бинарь живёт до перезагрузки страницы. */
export function createMemoryPhotoBlobs() {
  const map = new Map<string, unknown>();
  return {
    async put(key: string, value: unknown) {
      map.set(key, value);
      return key;
    },
    get: async (key: string) => map.get(key) || null,
    remove: async (key: string) => void map.delete(key),
    keys: async () => [...map.keys()],
    size: () => map.size,
  };
}

export const defaultPhotoBlobs = () =>
  globalThis.indexedDB ? createIdbPhotoBlobs() : createMemoryPhotoBlobs();
