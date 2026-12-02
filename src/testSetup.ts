/**
 * Node 25 自带一个未初始化的全局 localStorage（缺少 Storage 方法），
 * 它会遮住 jsdom 的实现，导致单测里 window.localStorage.clear 不存在。
 * 这里在测试环境初始化时补一个标准的内存实现。
 */
const store = new Map<string, string>();

const memoryStorage: Storage = {
  get length() {
    return store.size;
  },
  clear() {
    store.clear();
  },
  getItem(key: string) {
    return store.has(key) ? store.get(key)! : null;
  },
  key(index: number) {
    return Array.from(store.keys())[index] ?? null;
  },
  removeItem(key: string) {
    store.delete(key);
  },
  setItem(key: string, value: string) {
    store.set(key, String(value));
  },
};

function repairStorage(target: unknown): void {
  if (!target || typeof target !== "object") return;
  const holder = target as { localStorage?: Storage };
  try {
    if (holder.localStorage && typeof holder.localStorage.clear === "function") {
      return;
    }
    Object.defineProperty(target, "localStorage", {
      value: memoryStorage,
      configurable: true,
      writable: true,
    });
  } catch {
    /* 只读环境下忽略 */
  }
}

repairStorage(globalThis);
if (typeof window !== "undefined") repairStorage(window);
