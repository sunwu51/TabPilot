import { preparePreviewDocument } from './previewResources';
/* global chrome */
import { sandboxRequest } from '../api/sandbox/client';
import { guestAddress, parsePreviewLocation, previewRoute } from './previewProtocol';

const frame = document.getElementById('guest');
const channels = new Set();
let token;
let port;
let lease;
let html;
let currentPath;
let activeHttp = 0;
window.addEventListener('message', event => {
  if (event.source === frame.contentWindow && event.data?.type === 'sandbox-preview-ready' && html) { frame.contentWindow.postMessage({ type: 'sandbox-document', html }, '*'); return; }
  if (event.source === frame.contentWindow && event.data?.type === 'sandbox-navigate' && event.data.token === token) {
    loadDocument(event.data.path).catch(error => { document.getElementById('status').textContent = error.message; }); return;
  }
  if (event.source === frame.contentWindow && event.data?.type === 'sandbox-http' && event.data.token === token && event.ports[0]) {
    const channel = event.ports[0];
    if (activeHttp >= 16) { channel.postMessage({ error: 'Too many preview requests' }); channel.close(); return; }
    activeHttp++;
    Promise.resolve().then(async () => {
      const data = event.data;
      const target = guestAddress(port, data.path);
      const response = await fetch(chrome.runtime.getURL('sandbox-ports/' + token + target.pathname + target.search), { method: data.method, headers: data.headers, body: data.body });
      const body = await response.arrayBuffer();
      channel.postMessage({ status: response.status, headers: [...response.headers], body }, [body]);
    }).catch(error => channel.postMessage({ error: error.message })).finally(() => { activeHttp--; channel.close(); });
    return;
  }
  if (event.source !== frame.contentWindow || event.data?.type !== 'sandbox-ws' || event.data.token !== token || !event.ports[0]) return;
  const channel = event.ports[0];
  if (channels.size >= 16) { channel.postMessage({ kind: 'error' }); return; }
  const connection = chrome.runtime.connect({ name: 'sandbox-preview-ws' });
  channels.add(connection);
  connection.onMessage.addListener(data => channel.postMessage(data));
  connection.onDisconnect.addListener(() => { channels.delete(connection); channel.postMessage({ kind: 'closed', code: 1006 }); channel.close(); });
  channel.onmessage = ({ data }) => { if (['data', 'close'].includes(data?.kind)) connection.postMessage(data); };
  connection.postMessage({ kind: 'connect', port, path: event.data.path, protocols: event.data.protocols });
});

async function start() {
  const route = parsePreviewLocation(location);
  port = route.port;
  const target = guestAddress(port, route.path);
  if (!new URLSearchParams(location.search).has('local')) {
    const { url } = await sandboxRequest('pages_preview', { port, path: target.pathname + target.search });
    location.replace(url);
    return;
  }
  ({ token } = await sandboxRequest('preview', { port }));
  lease = chrome.runtime.connect({ name: 'sandbox-preview-lease' });
  lease.onDisconnect.addListener(() => { document.getElementById('status').textContent = 'Sandbox disconnected / 沙盒已断开，请刷新'; });
  lease.postMessage({ kind: 'attach' });
  await loadDocument(target.pathname + target.search);
}
async function loadDocument(path) {
  const target = guestAddress(port, path);
  currentPath = target.pathname + target.search;
  const response = await fetch(chrome.runtime.getURL('sandbox-ports/' + token + currentPath));
  if (!response.ok) throw new Error(await response.text());
  let source = await response.text();
  if (!response.headers.get('content-type')?.includes('text/html')) source = '<pre>' + source.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</pre>';
  html = await preparePreviewDocument(source, currentPath, port, guestPath => fetch(chrome.runtime.getURL('sandbox-ports/' + token + guestPath)), token);
  for (const channel of channels) channel.disconnect();
  frame.src = chrome.runtime.getURL('sandbox-ports/index.html?document=' + crypto.randomUUID());
  history.replaceState(null, '', location.pathname + '?local=1' + previewRoute(port, currentPath));
  document.getElementById('status').textContent = '';
}

start().catch(error => { document.getElementById('status').textContent = error.message; });
window.addEventListener('hashchange', () => {
  try {
    const route = parsePreviewLocation(location);
    if (route.port !== port) { location.reload(); return; }
    loadDocument(route.path).catch(error => { document.getElementById('status').textContent = error.message; });
  } catch (error) { document.getElementById('status').textContent = error.message; }
});
window.addEventListener('pagehide', () => { lease?.disconnect(); for (const channel of channels) channel.disconnect(); });
