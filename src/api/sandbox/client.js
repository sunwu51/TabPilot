/* global chrome */
import { SANDBOX_BOOT_TIMEOUT_MS, SANDBOX_IMAGE_TIMEOUT_MS, sandboxTimeoutMs } from './shared';

export async function sandboxRequest(action, payload = {}) {
  const response = await chrome.runtime.sendMessage({ ...payload, type: 'sandbox_manager', action });
  if (!response) throw new Error('Linux sandbox host did not respond');
  if (response.error) throw new Error(response.error);
  return response;
}

export async function runSandboxOperation(action, args = {}, { onTask } = {}) {
  const requestId = crypto.randomUUID();
  const { task } = await sandboxRequest('submit', { operation: action, args, requestId });
  onTask?.(task);
  const deadline = Date.now() + SANDBOX_IMAGE_TIMEOUT_MS + SANDBOX_BOOT_TIMEOUT_MS + sandboxTimeoutMs(args.timeoutMs) + 15000;
  while (Date.now() < deadline) {
    const { task: current } = await sandboxRequest('task', { requestId });
    if (current.state === 'completed') {
      const { ports } = await sandboxRequest('ports').catch(() => ({ ports: [] }));
      const { url: template } = await sandboxRequest('pages_preview', { port: 'PORT' });
      return { ...current.result, requestId, previewUrlTemplate: template,
        listeningPorts: ports.map(item => ({ ...item, previewUrl: template.replace('port=PORT', 'port=' + item.port), localPreviewUrl: chrome.runtime.getURL('sandbox-preview.html?local=1#/' + item.port + '/') })),
        accessNote: 'Guest localhost is separate from your machine. Use previewUrl for a top-level HTTPS page in this browser with TabPilot installed. The link contains a private session capability: do not publish it. Replace port=PORT in previewUrlTemplate; change its encoded path parameter for guest paths/query. GitHub Pages serves the static proxy program; HTTP/WebSocket traffic stays inside this browser. This is not a public Internet tunnel. An open preview keeps the VM awake.' };
    }
    if (current.state === 'failed' || current.state === 'cancelled') return { error: current.error, code: current.code, requestId };
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  await sandboxRequest('cancel', { requestId }).catch(() => {});
  return { error: 'Sandbox request timed out; cancellation requested', requestId };
}

export const sandboxExec = (command, opts = {}, callbacks) => runSandboxOperation('exec', { command, ...opts }, callbacks);
export const sandboxStatus = () => sandboxRequest('status');

// The Port goes directly to the offscreen document, never through a long-lived SW request.
export async function attachSandboxPty({ onData, onState, onError, cols = 80, rows = 24 }) {
  await sandboxRequest('ensure');
  const port = chrome.runtime.connect({ name: 'sandbox-pty' });
  let closed = false;
  port.onMessage.addListener(message => {
    if (message.kind === 'out') onData?.(message.data);
    if (message.kind === 'state') onState?.(message);
    if (message.kind === 'error') onError?.(message.error);
  });
  port.onDisconnect.addListener(() => {
    if (closed) return;
    closed = true;
    onError?.('Sandbox connection closed. Reconnect to continue.');
  });
  port.postMessage({ kind: 'attach', cols, rows });
  return {
    write(data) { if (!closed) port.postMessage({ kind: 'in', data }); },
    resize(cols, rows) { if (!closed) port.postMessage({ kind: 'resize', cols, rows }); },
    close() { if (!closed) { closed = true; port.disconnect(); } }
  };
}
