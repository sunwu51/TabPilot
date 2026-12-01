import { guestAddress, PREVIEW_LIMIT, PREVIEW_TIMEOUT } from './previewProtocol';
import { base64ToBytes, bytesToBase64 } from '../api/sandbox/shared';

export async function guestHttp(host, request) {
  const url = guestAddress(request.port, request.path);
  const abort = new AbortController();
  const lease = { abort: () => abort.abort() };
  if (host.previews.size >= 32) throw new Error('Too many preview connections');
  host.previews.add(lease);
  host.touch();
  let timer;
  try {
    const vm = await host.boot();
    timer = setTimeout(() => abort.abort(), PREVIEW_TIMEOUT);
    const headers = new Headers(request.headers);
    for (const key of [...headers.keys()]) if (/^(host|cookie|origin|referer|connection|upgrade|sec-|proxy-)/i.test(key)) headers.delete(key);
    const body = request.body ? base64ToBytes(request.body) : undefined;
    if (body?.length > PREVIEW_LIMIT) throw new Error('Preview request exceeds 4 MiB');
    const response = await vm.fetch(url.href, { method: request.method, headers, body, signal: abort.signal, redirect: 'manual' });
    const chunks = [];
    let size = 0;
    if (response.body) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > PREVIEW_LIMIT) throw new Error('Preview response exceeds 4 MiB');
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); }
    }
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    return { status: response.status, headers: [...response.headers], body: bytesToBase64(data) };
  } finally {
    clearTimeout(timer);
    abort.abort();
    host.previews.delete(lease);
    host.touch();
  }
}
