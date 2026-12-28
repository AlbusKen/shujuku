/**
 * tests/setup/web-storage.ts
 *
 * Node ≥22 会在 globalThis 上预置一个返回 undefined 的 localStorage / sessionStorage getter
 * （Web Storage 实验特性，需 --localstorage-file 才生效）。vitest 挂载 jsdom 全局时不覆盖
 * 已存在的键，于是 Node 的空壳遮蔽了 jsdom 的真实 Storage，导致 localStorage.clear() 抛
 * "Cannot read properties of undefined (reading 'clear')"。
 *
 * vitest 的 jsdom 环境里 window === globalThis，原生 Storage 对象无法单独取到，因此这里
 * 为 jsdom 环境提供一个与 tests/presentation-v2/router/router-store.test.ts 中
 * createMemoryStorage 语义一致的内存 Storage；已自行 stub 或已有真实实现的文件不受影响。
 */
const g = globalThis as unknown as Record<string, any>;

function createMemoryStorage_ACU(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function ensureWebStorage_ACU(key: 'localStorage' | 'sessionStorage'): void {
  // 仅处理浏览器-like 环境（jsdom）；纯 node 环境文件保持原样。
  if (typeof g.document === 'undefined') return;
  // 已有可用实现（文件自行 stub 或宿主提供）则不覆盖。
  if (typeof g[key] !== 'undefined' && g[key]) return;
  Object.defineProperty(g, key, {
    value: createMemoryStorage_ACU(),
    configurable: true,
    enumerable: false,
    writable: true,
  });
}

ensureWebStorage_ACU('localStorage');
ensureWebStorage_ACU('sessionStorage');
