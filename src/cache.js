const DEFAULT_STORAGE_KEY = 'dailymotion_cache_v1';
const DEFAULT_MAX_ENTRIES = 30;

/**
 * Creates an async TTL cache backed by `gopeed.storage` (or any `{ get, set }` adapter).
 * Gracefully degrades to a no-op if storage is unavailable or corrupted.
 */
export function createCache(storage, options = {}) {
  const storageKey = options.storageKey || DEFAULT_STORAGE_KEY;
  const maxEntries = typeof options.maxEntries === 'number' && options.maxEntries > 0 ? options.maxEntries : DEFAULT_MAX_ENTRIES;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();

  async function readStore() {
    if (!storage || typeof storage.get !== 'function') {
      return {};
    }
    try {
      const raw = await storage.get(storageKey);
      if (!raw || typeof raw !== 'string') {
        return {};
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  async function writeStore(store) {
    if (!storage || typeof storage.set !== 'function') {
      return;
    }
    try {
      await storage.set(storageKey, JSON.stringify(store));
    } catch {
      // Ignore storage write errors so downloads never fail due to cache persistence
    }
  }

  function pruneExpired(store, currentTime) {
    const next = {};
    for (const [k, entry] of Object.entries(store)) {
      if (entry && typeof entry === 'object' && typeof entry.expiresAt === 'number' && entry.expiresAt > currentTime) {
        next[k] = entry;
      }
    }
    return next;
  }

  return {
    async get(key) {
      if (!key) {
        return null;
      }
      const currentTime = now();
      const store = await readStore();
      const entry = store[key];
      if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= currentTime) {
        return null;
      }
      return entry.value;
    },

    async set(key, value, ttlMs) {
      if (!key || typeof ttlMs !== 'number' || ttlMs <= 0) {
        return;
      }
      const currentTime = now();
      const store = pruneExpired(await readStore(), currentTime);
      store[key] = {
        value,
        expiresAt: currentTime + ttlMs,
        updatedAt: currentTime,
      };

      const entries = Object.entries(store);
      if (entries.length > maxEntries) {
        entries.sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0));
        const toKeep = entries.slice(entries.length - maxEntries);
        const trimmed = {};
        for (const [k, v] of toKeep) {
          trimmed[k] = v;
        }
        await writeStore(trimmed);
        return;
      }

      await writeStore(store);
    },
  };
}
