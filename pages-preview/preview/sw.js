const BASE = new URL('.', self.location.href).pathname;
const CACHE = 'tabpilot-preview-v6';
const STATIC = ['index.html', 'bridge.js', 'launcher.js', 'style.css'].map(name => BASE + name);
const routes = new Map();
const waiters = new Map();
function clientConnection(id, session) {
  const current = routes.get(id);
  if (current?.channel && current.session === session) return Promise.resolve(current);
  return new Promise(resolve => {
    const pending = waiters.get(id) || new Set();
    const done = connection => {
      if (connection && connection.session !== session) return;
      clearTimeout(timer); pending.delete(done);
      if (!pending.size) waiters.delete(id);
      resolve(connection);
    };
    const timer = setTimeout(() => done(null), 10000);
    pending.add(done); waiters.set(id, pending);
  });
}
function parse(value) {
  const url = new URL(value, self.location.origin);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE + 'vm/')) return null;
  const match = /^([A-Za-z0-9_-]{11}|[a-f0-9-]{36})-(\d+)(\/.*)?$/.exec(url.pathname.slice((BASE + 'vm/').length));
  return match ? { session: match[1], port: Number(match[2]), path: (match[3] || '/') + url.search } : null;
}
const vmUrl = (route, path) => BASE + 'vm/' + route.session + '-' + route.port + path;
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(STATIC)).then(() => self.skipWaiting())); });
self.addEventListener('activate', event => { event.waitUntil(Promise.all([self.clients.claim(), caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('tabpilot-preview-') && key !== CACHE).map(key => caches.delete(key))))])); });
self.addEventListener('message', event => {
  if (event.data?.kind === 'tabpilot-route' && event.source?.id) {
    const old = routes.get(event.source.id);
    if (event.ports[0]) { old?.channel?.close(); event.ports[0].postMessage({ kind: 'tabpilot-connected', version: 6 }); }
    routes.set(event.source.id, { session: event.data.session, port: event.data.port, channel: event.ports[0] || old?.channel, seen: Date.now() });
    for (const resolve of waiters.get(event.source.id) || []) resolve(routes.get(event.source.id));
    for (const [id, value] of routes) if (value.seen && Date.now() - value.seen > 60000) { value.channel?.close(); routes.delete(id); }
  }
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (STATIC.includes(url.pathname) || url.pathname === BASE || url.pathname === BASE + 'sw.js') {
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname === BASE ? BASE + 'index.html' : url.pathname))); return;
  }
  event.respondWith(handle(event));
});
async function handle(event) {
  let route = parse(event.request.url);
  const source = routes.get(event.clientId);
  const context = source || (event.request.referrer && parse(event.request.referrer));
  if (!route && context) {
    const url = new URL(event.request.url);
    route = { ...context, path: url.pathname + url.search };
    if (event.request.mode === 'navigate') return Response.redirect(vmUrl(route, route.path), 307);
  }
  if (!route) return fetch(event.request);
  // Do not await clients.get/matchAll here: during navigation Chrome can wait
  // for document load, while that document is waiting for these very assets.
  // The preload scanner may request assets before the injected bridge runs.
  // Wait for this document, rather than dispatching to the departing launcher.
  const client = event.request.mode !== 'navigate' && event.clientId
    ? await clientConnection(event.clientId, route.session)
    : [source, ...[...routes.values()].reverse()].find(item => item?.channel && item.session === route.session);
  if (!client) return new Response('Preview disconnected. Reopen the link from TabPilot.', { status: 503 });
  if (event.resultingClientId) routes.set(event.resultingClientId, route);
  try { return await proxy(event.request, route, client); }
  catch (error) { return new Response('Sandbox preview: ' + error.message, { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
}
async function proxy(request, route, client) {
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
  if (body?.byteLength > 4 * 1024 * 1024) throw new Error('Request exceeds 4 MiB');
  const channel = new MessageChannel(), id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let stream, html = false, chunks = [], size = 0, response, settled = false;
    let timer = setTimeout(() => finish(new Error('Sandbox response timed out')), 420000);
    function finish(error) {
      clearTimeout(timer); channel.port1.postMessage({ kind: 'cancel' }); channel.port1.close();
      if (error) { if (!settled) reject(error); else stream?.error(error); }
    }
    channel.port1.onmessage = ({ data }) => {
      try {
        if (data.kind === 'error') { finish(new Error(data.error)); return; }
        if (data.kind === 'head') {
          clearTimeout(timer);
          const headers = new Headers(data.headers);
          headers.set('Cache-Control', 'no-store'); headers.set('Referrer-Policy', 'same-origin');
          const location = headers.get('location');
          if (location) {
            const target = new URL(location, 'http://localhost:' + route.port + route.path);
            if (['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) headers.set('location', vmUrl({ ...route, port: Number(target.port || 80) }, target.pathname + target.search + target.hash));
          }
          response = { status: data.status, headers };
          html = request.method !== 'HEAD' && /text\/html/i.test(headers.get('content-type') || '') && ![204, 205, 304].includes(data.status);
          if (!html) {
            const readable = new ReadableStream({ start(controller) { stream = controller; }, pull() { channel.port1.postMessage({ kind: 'ack' }); }, cancel() { finish(); } });
            settled = true; resolve(new Response([204, 205, 304].includes(data.status) || request.method === 'HEAD' ? null : readable, response));
          }
        } else if (data.kind === 'chunk') {
          if (html) {
            size += data.data.byteLength;
            if (size > 8 * 1024 * 1024) throw new Error('HTML exceeds 8 MiB');
            chunks.push(new Uint8Array(data.data)); channel.port1.postMessage({ kind: 'ack' });
          } else { stream.enqueue(new Uint8Array(data.data)); if (stream.desiredSize > 0) channel.port1.postMessage({ kind: 'ack' }); }
        } else if (data.kind === 'end') {
          if (html) {
            const bytes = new Uint8Array(size); let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
            const text = new TextDecoder().decode(bytes).replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '');
            const injection = '<meta name="referrer" content="same-origin"><script src="' + BASE + 'bridge.js?v=6"></script>';
            const output = /<head\b[^>]*>/i.test(text) ? text.replace(/<head\b[^>]*>/i, match => match + injection) : injection + text;
            settled = true; resolve(new Response(output, response));
          } else stream?.close();
          clearTimeout(timer); channel.port1.close();
        }
      } catch (error) { finish(error); }
    };
    client.channel.postMessage({ kind: 'tabpilot-http', id, session: route.session, port: route.port, path: route.path, method: request.method, headers: [...request.headers], body }, [channel.port2, ...(body ? [body] : [])]);
  });
}
