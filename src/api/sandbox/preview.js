/* global chrome */
import { base64ToBytes, bytesToBase64 } from './shared';
import { PREVIEW_LIMIT } from '../../sandbox/previewProtocol';

export async function servePreview(request) {
  try {
    const url = new URL(request.url);
    const match = /^\/sandbox-ports\/([a-f0-9-]{36})(\/.*)$/.exec(url.pathname);
    if (!match) throw new Error('Invalid preview URL');
    const token = match[1];
    const key = 'sandbox-preview:' + token;
    const config = (await chrome.storage.session.get(key))[key];
    if (!config) throw new Error('Preview expired. Reopen its preview page.');
    const { sandboxSettings } = await chrome.storage.local.get('sandboxSettings');
    if (!sandboxSettings?.enabled) throw new Error('Linux sandbox is disabled');
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : new Uint8Array(await request.arrayBuffer());
    if (body?.length > PREVIEW_LIMIT) throw new Error('Preview request exceeds 4 MiB');
    const result = await chrome.runtime.sendMessage({ type: 'sandbox_host', action: 'http', port: config.port,
      path: match[2] + url.search, method: request.method, headers: [...request.headers], body: body && bytesToBase64(body) });
    if (!result || result.error) throw new Error(result?.error || 'Sandbox host stopped. Reopen the preview.');
    const headers = new Headers(result.headers);
    const root = chrome.runtime.getURL('sandbox-ports/' + token);
    const data = base64ToBytes(result.body);
    const location = headers.get('location');
    if (location) {
      const target = new URL(location, 'http://localhost:' + config.port + match[2]);
      if (target.origin !== new URL('http://localhost:' + config.port).origin) throw new Error('Preview redirects must stay inside the guest port');
      headers.set('location', root + target.pathname + target.search + target.hash);
    }
    for (const key of ['content-length', 'content-encoding', 'set-cookie', 'content-security-policy', 'x-frame-options', 'access-control-allow-credentials']) headers.delete(key);
    headers.set('access-control-allow-origin', '*');
    headers.set('cache-control', 'no-store');
    headers.set('content-security-policy', "sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' " + chrome.runtime.getURL('') + "; style-src 'unsafe-inline' " + chrome.runtime.getURL('') + "; img-src data: blob: " + chrome.runtime.getURL('') + "; connect-src " + chrome.runtime.getURL('') + "; font-src data: " + chrome.runtime.getURL('') + "; frame-src 'none'; object-src 'none'; base-uri " + chrome.runtime.getURL(''));
    return new Response(request.method === 'HEAD' || [204, 205, 304].includes(result.status) ? null : data, { status: result.status, headers });
  } catch (error) { return new Response(error.message, { status: 502, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' } }); }
}
