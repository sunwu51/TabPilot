import { guestAddress, PREVIEW_LIMIT, PREVIEW_TIMEOUT } from './previewProtocol';
import { base64ToBytes, bytesToBase64 } from '../api/sandbox/shared';
import { bridgeGuestWebSocket } from './guestWebSocket';

// A trusted SW forwards authenticated external connections to this narrow broker.
export function attachPagesPreview(host, port) {
  if (host.previews.size >= 32) { port.disconnect(); return; }
  const requests = new Map();
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    for (const request of requests.values()) request.abort.abort();
    requests.clear(); host.previews.delete(lease); host.touch();
  };
  const lease = { abort: () => { cleanup(); port.disconnect(); } };
  host.previews.add(lease);
  host.touch();
  const post = data => { try { port.postMessage(data); } catch { /* Closed. */ } };
  port.onDisconnect.addListener(cleanup);
  port.onMessage.addListener(message => {
    if (closed) return;
    const id = message?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return;
    const existing = requests.get(id);
    if (message.kind === 'cancel') { existing?.abort.abort(); return; }
    if (message.kind === 'ack') { existing?.ack?.(); return; }
    if (['ws-data', 'ws-close'].includes(message.kind)) {
      existing?.listeners.forEach(fn => fn({ ...message, kind: message.kind === 'ws-data' ? 'data' : 'close' })); return;
    }
    if (!['http', 'ws-open'].includes(message.kind) || existing) return;
    if (requests.size >= 16) { post({ id, kind: 'error', error: 'Too many preview requests' }); return; }
    const request = { abort: new AbortController(), listeners: new Set() };
    requests.set(id, request);
    void (async () => {
      guestAddress(message.port, message.path);
      const vm = await host.boot();
      request.abort.signal.throwIfAborted();
      if (message.kind === 'ws-open') {
        await bridgeGuestWebSocket(vm, message.port, message, {
          onMessage: { addListener: fn => request.listeners.add(fn) },
          postMessage: data => post({ ...data, id, kind: 'ws-' + data.kind })
        }, request.abort.signal);
      } else await streamHttp(vm, message, request, data => post({ ...data, id }));
    })().catch(error => post({ id, kind: 'error', error: error.message }))
      .finally(() => { request.abort.abort(); requests.delete(id); });
  });
}

export async function streamHttp(vm, request, state, post) {
  const url = guestAddress(request.port, request.path);
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(request.method)) throw new Error('Unsupported HTTP method');
  const headers = new Headers(request.headers);
  for (const key of [...headers.keys()]) if (/^(host|cookie|origin|referer|connection|upgrade|sec-|proxy-)/i.test(key)) headers.delete(key);
  if (request.body && request.body.length > PREVIEW_LIMIT * 1.4) throw new Error('Request exceeds 4 MiB');
  const body = request.body ? base64ToBytes(request.body) : undefined;
  if (body?.length > PREVIEW_LIMIT) throw new Error('Request exceeds 4 MiB');
  const timer = setTimeout(() => state.abort.abort(), PREVIEW_TIMEOUT);
  let reader;
  try {
    const response = await vm.fetch(url.href, { method: request.method, headers, body, signal: state.abort.signal, redirect: 'manual' });
    clearTimeout(timer); // Streams (including SSE) may outlive the response-header deadline.
    const outputHeaders = [...response.headers].filter(([key]) => !/^(set-cookie|content-encoding|content-length|transfer-encoding|connection|content-security-policy|x-frame-options|service-worker-allowed)$/i.test(key));
    post({ kind: 'head', status: response.status, headers: outputHeaders });
    if (response.body && request.method !== 'HEAD') {
      reader = response.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let at = 0; at < value.length; at += 128 * 1024) {
          state.abort.signal.throwIfAborted();
          await new Promise((resolve, reject) => {
            const cancel = () => finish(new Error('Preview request cancelled'));
            const timeout = setTimeout(() => finish(new Error('Preview receiver timed out')), 60000);
            const finish = error => { clearTimeout(timeout); state.ack = null; state.abort.signal.removeEventListener('abort', cancel); error ? reject(error) : resolve(); };
            state.ack = () => finish();
            state.abort.signal.addEventListener('abort', cancel, { once: true });
            post({ kind: 'chunk', data: bytesToBase64(value.subarray(at, at + 128 * 1024)) });
          });
        }
      }
    }
    post({ kind: 'end' });
  } finally { clearTimeout(timer); await reader?.cancel().catch(() => {}); }
}
