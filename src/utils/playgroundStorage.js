import shimSource from "./playgroundStorageShim.js?raw";
import { normalizePlaygroundStorageEntries } from "./playgroundStorageEntries";

export const PLAYGROUND_STORAGE_MESSAGE = "playground-storage";

// Must be the first script in the preview so user code only ever sees the adapter.
export function buildPlaygroundStorageScript({ local, session } = {}) {
  const initial = {
    local: normalizePlaygroundStorageEntries(local ? [...local] : []),
    session: normalizePlaygroundStorageEntries(session ? [...session] : [])
  };
  // Escape "<" so stored values containing "</script>" cannot end the tag early.
  const data = JSON.stringify(initial).replace(/</g, "\\u003c");
  const source = shimSource.replace("export function", "function");
  return `<script>(${source})(${data});</script>`;
}

/**
 * Apply one mutation reported by the preview shim to the matching Map.
 * Returns the area name ("local" / "session") when something changed, otherwise null.
 */
export function applyPlaygroundStorageMessage(stores, message) {
  if (!message || message.type !== PLAYGROUND_STORAGE_MESSAGE) return null;
  const store = stores[message.area];
  if (!(store instanceof Map)) return null;
  if (message.op === "set" && typeof message.key === "string" && typeof message.value === "string") {
    store.set(message.key, message.value);
    return message.area;
  }
  if (message.op === "remove" && typeof message.key === "string") {
    return store.delete(message.key) ? message.area : null;
  }
  if (message.op === "clear") {
    if (store.size === 0) return null;
    store.clear();
    return message.area;
  }
  return null;
}
