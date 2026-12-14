// The WebIDE host page publishes its dev server state here so the agent tool can read
// the status and Vite log without opening or messaging the page.
const LOG_TAIL_CHARS = 8000;
const PUBLISH_INTERVAL_MS = 500;

export const webIdeStatusKey = projectId => `webide-status:${projectId}`;

function sessionStorage() {
  return globalThis.chrome?.storage?.session;
}

export async function writeWebIdeStatus(projectId, state) {
  const entry = {
    status: state.status,
    message: state.message || "",
    port: state.port ?? null,
    log: String(state.log || "").slice(-LOG_TAIL_CHARS),
    updatedAt: Date.now()
  };
  await sessionStorage()?.set({ [webIdeStatusKey(projectId)]: entry }).catch(() => {});
}

export async function readWebIdeStatus(projectId) {
  const key = webIdeStatusKey(projectId);
  const stored = await sessionStorage()?.get(key).catch(() => ({}));
  return stored?.[key] || null;
}

export async function clearWebIdeStatus(projectId) {
  await sessionStorage()?.remove(webIdeStatusKey(projectId)).catch(() => {});
}

/** Publish at most once per interval (log output can arrive in bursts), keeping the latest state. */
export function createStatusPublisher(projectId, { write = writeWebIdeStatus, intervalMs = PUBLISH_INTERVAL_MS } = {}) {
  let latest = null;
  let timer = null;
  const flush = () => {
    timer = null;
    if (latest) void write(projectId, latest);
  };
  return {
    publish(state) {
      latest = state;
      if (!timer) timer = setTimeout(flush, intervalMs);
    },
    flush() {
      clearTimeout(timer);
      flush();
    }
  };
}
