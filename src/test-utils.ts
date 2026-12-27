import { vi } from 'vitest';

export function stubLocalStorage() {
  const store = new Map<string, unknown>();
  const get = vi.fn(async (key: string) =>
    store.has(key) ? { [key]: store.get(key) } : {});
  const set = vi.fn(async (items: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(items)) store.set(key, value);
  });
  const remove = vi.fn(async (key: string) => {
    store.delete(key);
  });

  vi.stubGlobal('chrome', { storage: { local: { get, set, remove } } });
  return { store, get, set, remove };
}
