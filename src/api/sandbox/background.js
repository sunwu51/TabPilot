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
  if (message.action === 'save_settings') {
    const next = normalizeSandboxSettings(message.settings);
    if (exists && JSON.stringify(next) !== JSON.stringify(settings)) {
      const status = await hostRequest('status');
      if (status.activeTasks || status.terminals || status.state === 'booting') throw new Error('Stop the sandbox before changing its settings');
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
  if (['ensure', 'submit'].includes(message.action)) {
    await ensureSandboxHost(settings);
    if (message.action === 'ensure') return { ready: true };
    return hostRequest('submit', { operation: message.operation, args: message.args, requestId: message.requestId });
  }
  if (['task', 'cancel'].includes(message.action)) {
    if (!exists) throw new Error('Sandbox host stopped; this task was interrupted and its result is unavailable');
    return hostRequest(message.action, { requestId: message.requestId });
  }
  throw new Error(`Unknown sandbox action: ${message.action}`);
}

export function registerSandboxBackground() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'sandbox_manager') return false;
    if (!isSandboxPageSender(sender)) { sendResponse({ error: 'Sandbox requests must originate from an extension page' }); return false; }
    if (message.action === 'idle_shutdown' && sender.url !== hostUrl()) { sendResponse({ error: 'Invalid idle shutdown sender' }); return false; }
    // Serialise lifecycle mutations; polling and task submission are short operations.
    const operation = management.then(() => handleRequest(message));
    management = operation.catch(() => {});
    operation.then(sendResponse, error => sendResponse({ error: error.message }));
    return true;
  });
}
