// Serialized into the playground preview (an opaque-origin srcdoc iframe) as raw source,
// so it must stay self-contained: no imports and no references to module scope.
// The preview has no origin, so the native localStorage / sessionStorage throw SecurityError.
// This replaces both with in-memory Storage look-alikes seeded from `initial`, and reports
// every mutation to the parent playground page, which keeps the authoritative copy.
// No quota is enforced, unlike Chrome's ~5MB localStorage limit.
export function playgroundStorageShim(initial, win = window) {
  const storageProto = (win.Storage && win.Storage.prototype) || Object.prototype;
  const post = message => {
    try {
      win.parent.postMessage(Object.assign({ type: "playground-storage" }, message), "*");
    } catch {
      // The parent is gone; the in-memory copy still works for this document.
    }
  };

  const createStorage = (area, entries) => {
    const data = new Map(Array.isArray(entries) ? entries : []);
    const api = {
      key(index) {
        const position = Math.trunc(Number(index)) || 0;
        if (position < 0 || position >= data.size) return null;
        let current = 0;
        for (const name of data.keys()) {
          if (current === position) return name;
          current += 1;
        }
        return null;
      },
      getItem(name) {
        const key = String(name);
        return data.has(key) ? data.get(key) : null;
      },
      setItem(name, value) {
        const key = String(name);
        const text = String(value);
        if (data.get(key) === text) return;
        data.set(key, text);
        post({ area, op: "set", key, value: text });
      },
      removeItem(name) {
        const key = String(name);
        if (!data.delete(key)) return;
        post({ area, op: "remove", key });
      },
      clear() {
        if (data.size === 0) return;
        data.clear();
        post({ area, op: "clear" });
      }
    };
    const target = Object.create(storageProto);
    const isApi = prop => Object.prototype.hasOwnProperty.call(api, prop) || prop === "length";
    return new Proxy(target, {
      get(obj, prop) {
        if (prop === "length") return data.size;
        if (Object.prototype.hasOwnProperty.call(api, prop)) return api[prop];
        // Like native Storage, prototype members win over stored keys of the same name.
        if (prop in obj) return Reflect.get(obj, prop);
        return typeof prop === "string" && data.has(prop) ? data.get(prop) : undefined;
      },
      set(obj, prop, value) {
        if (typeof prop === "symbol") return Reflect.set(obj, prop, value);
        api.setItem(prop, value);
        return true;
      },
      deleteProperty(obj, prop) {
        if (typeof prop === "string") api.removeItem(prop);
        return true;
      },
      has(obj, prop) {
        return (typeof prop === "string" && data.has(prop)) || isApi(prop) || prop in obj;
      },
      ownKeys() {
        return [...data.keys()];
      },
      getOwnPropertyDescriptor(obj, prop) {
        if (typeof prop !== "string" || !data.has(prop)) return undefined;
        return { value: data.get(prop), writable: true, enumerable: true, configurable: true };
      },
      defineProperty(obj, prop, descriptor) {
        if (typeof prop === "string" && "value" in descriptor) api.setItem(prop, descriptor.value);
        return true;
      }
    });
  };

  const install = (name, storage) => {
    try {
      Object.defineProperty(win, name, { configurable: true, enumerable: true, get: () => storage });
    } catch {
      // Leave the native accessor in place if the browser refuses the override.
    }
  };
  install("localStorage", createStorage("local", initial && initial.local));
  install("sessionStorage", createStorage("session", initial && initial.session));
}
