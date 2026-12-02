import { servePreview } from './preview';
import { getPagesPreview, registerPagesPreview } from './pages';
/* global chrome */
import { SANDBOX_DEFAULT_SETTINGS, normalizeSandboxSettings } from './shared';

let creating;
let management = Promise.resolve();
const hostUrl = () => chrome.runtime.getURL('sandbox-host.html');

export function isSandboxPageSender(sender) {
  return sender?.id === chrome.runtime.id && typeof sender.url === 'string' &&
    sender.url.startsWith(chrome.runtime.getURL('')) && sender.origin !== 'null';
}

async function hasHost() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [hostUrl()] });
  return contexts.length > 0;
}

async function hostRequest(action, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type: 'sandbox_host', action, ...payload });
  if (!response) throw new Error('Linux sandbox host is unavailable');
  if (response.error) throw new Error(response.error);
  return response;
}

export async function ensureSandboxHost(settings) {
  if (!chrome.offscreen || !chrome.runtime.getContexts) throw new Error('Linux sandbox requires Chrome / Edge 137+');
  if (!creating) {
    creating = (async () => {
      if (!await hasHost()) {
        await chrome.offscreen.createDocument({ url: 'sandbox-host.html', reasons: ['WORKERS'], justification: 'Run the local Linux sandbox kernel in WebAssembly Web Workers with a persistent disk.' });
      }
      const deadline = Date.now() + 10000;
      for (;;) {
        try { await hostRequest('configure', { settings }); return; }
        catch (error) {
          if (Date.now() >= deadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }
    })().finally(() => { creating = undefined; });
  }
  await creating;
}

async function loadSettings() {
  const { sandboxSettings } = await chrome.storage.local.get({ sandboxSettings: SANDBOX_DEFAULT_SETTINGS });
  return normalizeSandboxSettings(sandboxSettings);
}

async function handleRequest(message) {
  const settings = await loadSettings();
  const exists = chrome.runtime.getContexts && await hasHost();
  if (message.action === 'status') {
    return { settings, ...(exists ? await hostRequest('status') : { state: 'stopped', tasks: [], activeTasks: 0, terminals: 0 }) };
  }
  if (message.action === 'ports') return exists ? hostRequest('ports') : { ports: [] };
  if (message.action === 'save_settings') {
    const next = normalizeSandboxSettings(message.settings);
    if (exists && JSON.stringify(next) !== JSON.stringify(settings)) {
      const status = await hostRequest('status');
      if (status.activeTasks || status.runningJobs || status.terminals || status.previews || status.transfers || status.state === 'booting') throw new Error('Stop the sandbox before changing its settings');
      await hostRequest('shutdown');
      await chrome.offscreen.closeDocument();
    }
    await chrome.storage.local.set({ sandboxSettings: next });
    return { settings: next };
  }
  if (['shutdown', 'destroy', 'idle_shutdown'].includes(message.action)) {
    if (message.action === 'destroy' && message.confirm !== 'DELETE_SANDBOX_DATA') throw new Error('Factory reset requires explicit confirmation');
    if (!exists && message.action !== 'destroy') return { state: 'stopped' };
    if (!exists) await ensureSandboxHost(settings);
    const result = await hostRequest(message.action === 'idle_shutdown' ? 'idle_shutdown' : message.action);
    if (!result.busy) await chrome.offscreen.closeDocument();
    return result;
  }
  if (!settings.enabled) throw new Error('Linux sandbox is disabled in settings');
  if (message.action === 'pages_preview') return getPagesPreview(message.port, message.path || '/');
  if (['ensure', 'submit', 'preview', 'list_files'].includes(message.action)) {
    await ensureSandboxHost(settings);
    if (message.action === 'list_files') return { ready: true };
    if (message.action === 'ensure') return { ready: true };
    if (message.action === 'preview') {
      if (!Number.isInteger(message.port) || message.port < 1 || message.port > 65535) throw new Error('Invalid guest port');
      const entries = await chrome.storage.session.get(null);
      const keys = Object.keys(entries).filter(key => key.startsWith('sandbox-preview:'));
      if (keys.length >= 32) await chrome.storage.session.remove(keys.slice(0, keys.length - 31));
      const token = crypto.randomUUID();
      await chrome.storage.session.set({ ['sandbox-preview:' + token]: { port: message.port } });
      return { token };
    }
    return hostRequest('submit', { operation: message.operation, args: message.args, requestId: message.requestId });
  }
  if (['task', 'cancel'].includes(message.action)) {
    if (!exists) throw new Error('Sandbox host stopped; this task was interrupted and its result is unavailable');
    return hostRequest(message.action, { requestId: message.requestId });
  }
  throw new Error(`Unknown sandbox action: ${message.action}`);
}

export function registerSandboxBackground() {
  registerPagesPreview({ ensureHost: ensureSandboxHost, loadSettings });
  self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (url.origin !== new URL(chrome.runtime.getURL('')).origin || !url.pathname.startsWith('/sandbox-ports/')) return;
    event.respondWith(servePreview(event.request));
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'sandbox_manager') return false;
    if (!isSandboxPageSender(sender)) { sendResponse({ error: 'Sandbox requests must originate from an extension page' }); return false; }
    if (message.action === 'idle_shutdown' && sender.url !== hostUrl()) { sendResponse({ error: 'Invalid idle shutdown sender' }); return false; }
    if (message.action === 'list_files' && sender.url !== chrome.runtime.getURL('webshell.html')) { sendResponse({ error: 'File browsing is only available in Webshell' }); return false; }
    // Serialise lifecycle mutations; polling and task submission are short operations.
    const operation = management.then(() => handleRequest(message));
    management = operation.catch(() => {});
    // Listing can wake the VM and download an image; keep status and shutdown responsive.
    const response = message.action === 'list_files' ? operation.then(() => hostRequest('list_files', { path: message.path })) : operation;
    response.then(sendResponse, error => sendResponse({ error: error.message }));
    return true;
  });
}
