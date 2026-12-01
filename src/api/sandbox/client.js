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
      return { ...current.result, requestId, previewUrlTemplate: chrome.runtime.getURL('sandbox-preview.html#/PORT/'),
        listeningPorts: ports.map(item => ({ ...item, previewUrl: chrome.runtime.getURL('sandbox-preview.html#/' + item.port + '/') })),
        accessNote: 'Guest localhost is separate from your machine. Open previewUrl in the browser with TabPilot installed. Append the guest path/query after #/PORT/; only HTTP/WebSocket is proxied. This is not a public Internet URL.' };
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
