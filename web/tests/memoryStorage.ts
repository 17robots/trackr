/** In-memory Storage mock for Bun unit tests. */
export function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

/** Runs `fn` with a fresh in-memory `globalThis.localStorage`, restoring the original descriptor afterward. */
export function withMemoryLocalStorage<T>(fn: (storage: Storage) => T): T {
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = makeMemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: storage,
  });
  try {
    return fn(storage);
  } finally {
    if (origDesc) Object.defineProperty(globalThis, "localStorage", origDesc);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}
