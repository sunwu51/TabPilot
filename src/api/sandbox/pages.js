/* global chrome */
import { isPagesSender, pagesLaunchUrl, PAGES_SESSION_KEY, PAGES_SESSION_MS } from '../../sandbox/pagesProtocol';

export async function getPagesPreview(port, path = '/') {
  let session = (await chrome.storage.session.get(PAGES_SESSION_KEY))[PAGES_SESSION_KEY];
  if (!session || session.expiresAt <= Date.now()) {
    session = { id: crypto.randomUUID(), token: crypto.randomUUID() + crypto.randomUUID(), expiresAt: Date.now() + PAGES_SESSION_MS };
    await chrome.storage.session.set({ [PAGES_SESSION_KEY]: session });
  }
  return { url: pagesLaunchUrl(chrome.runtime.id, session, port, path) };
}

// The external site receives only a short-lived HTTP / WS capability, never tools.
export function registerPagesPreview({ ensureHost, loadSettings }) {
  chrome.runtime.onConnectExternal.addListener(port => {
    if (port.name !== 'tabpilot-pages-preview' || !isPagesSender(port.sender)) { port.disconnect(); return; }
    let internal, authenticated = false, disconnected = false;
    const timeout = setTimeout(() => port.disconnect(), 10000);
    const fail = error => {
      try { port.postMessage({ kind: 'fatal', error: error.message }); } catch { /* Closed. */ }
      port.disconnect();
      internal?.disconnect();
    };
    port.onDisconnect.addListener(() => { disconnected = true; clearTimeout(timeout); internal?.disconnect(); });
    port.onMessage.addListener(message => {
      if (authenticated) {
        // Host handles request validation and per-connection limits.
        if (['http', 'ws-open', 'ws-data', 'ws-close', 'ack', 'cancel'].includes(message?.kind)) internal?.postMessage(message);
        return;
      }
      if (message?.kind !== 'hello') return;
      authenticated = true; // Reject duplicate handshakes while authentication is pending.
      void (async () => {
        const session = (await chrome.storage.session.get(PAGES_SESSION_KEY))[PAGES_SESSION_KEY];
        if (!session || session.id !== message.session || session.token !== message.token || session.expiresAt <= Date.now()) throw new Error('Preview link expired. Reopen it from TabPilot.');
        const settings = await loadSettings();
        if (!settings.enabled) throw new Error('Linux sandbox is disabled');
        await ensureHost(settings);
        if (disconnected) return;
        internal = chrome.runtime.connect({ name: 'sandbox-pages-preview' });
        internal.onMessage.addListener(data => { try { port.postMessage(data); } catch { internal.disconnect(); } });
        internal.onDisconnect.addListener(() => fail(new Error('Sandbox disconnected. Reopen the preview.')));
        clearTimeout(timeout);
        port.postMessage({ kind: 'ready' });
      })().catch(fail);
    });
  });
}
