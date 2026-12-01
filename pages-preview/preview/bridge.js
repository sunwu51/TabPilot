/* global chrome */
(() => {
  'use strict';
  const base = new URL('.', document.currentScript.src).pathname;
  const routeRE = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + 'vm/([A-Za-z0-9_-]{11}|[a-f0-9-]{36})-(\\d+)(/.*)?$');
  const here = routeRE.exec(location.pathname);
  const hash = new URLSearchParams(location.hash.slice(1));
  let config;
  try {
    if (!here && hash.has('token')) {
      config = { extension: hash.get('extension'), session: hash.get('session'), token: hash.get('token') };
      if (!/^[a-p]{32}$/.test(config.extension) || !/^(?:[A-Za-z0-9_-]{11}|[a-f0-9-]{36})$/.test(config.session)) throw new Error('Invalid preview link');
      sessionStorage.setItem('tabpilot-preview:' + config.session, JSON.stringify(config));
      history.replaceState(null, '', location.pathname); // Capability never enters request paths or referrers.
    } else if (here) config = JSON.parse(sessionStorage.getItem('tabpilot-preview:' + here[1]));
    if (!config) return;
  } catch (error) { console.error(error); return; }
  const portNumber = Number(here ? here[2] : hash.get('port'));
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return;
  const path = here ? (here[3] || '/') + location.search : hash.get('path') || '/';
  const route = (port, path = '/') => base + 'vm/' + config.session + '-' + port + (path.startsWith('/') ? path : '/' + path);
  const waiting = new Map(), sockets = new Map();
  let connection, stopped = false, readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  ready.catch(() => {});
  const api = window.TabPilotPreview = { base, session: config.session, port: portNumber, path, route, ready };
  const decode = data => Uint8Array.from(atob(data), value => value.charCodeAt(0));
  const encode = bytes => { let value = ''; for (let at = 0; at < bytes.length; at += 8192) value += String.fromCharCode(...bytes.subarray(at, at + 8192)); return btoa(value); };
  const send = data => connection.postMessage(data);
  const fail = error => {
    readyReject(error);
    for (const channel of waiting.values()) { channel.postMessage({ kind: 'error', error: error.message }); channel.close(); }
    waiting.clear();
    for (const socket of sockets.values()) socket.receive({ kind: 'error', error: error.message });
    console.error('TabPilot preview:', error.message);
  };
  try {
    if (!window.chrome?.runtime?.connect) throw new Error('TabPilot is unavailable. Reload the updated extension, then reopen the preview. 请重新加载扩展后再打开预览。');
    connection = chrome.runtime.connect(config.extension, { name: 'tabpilot-pages-preview' });
    connection.onMessage.addListener(message => {
      if (message.kind === 'ready') { readyResolve(); return; }
      if (message.kind === 'fatal') { fail(new Error(message.error)); return; }
      if (sockets.has(message.id)) { sockets.get(message.id).receive(message); return; }
      const channel = waiting.get(message.id);
      if (!channel) return;
      if (message.kind === 'chunk') {
        const bytes = decode(message.data);
        channel.postMessage({ kind: 'chunk', data: bytes.buffer }, [bytes.buffer]);
      } else channel.postMessage(message);
      if (['end', 'error'].includes(message.kind)) { waiting.delete(message.id); channel.close(); }
    });
    connection.onDisconnect.addListener(() => { if (!stopped) fail(new Error(chrome.runtime.lastError?.message || 'Sandbox connection closed. Reopen the preview.')); });
    send({ kind: 'hello', session: config.session, token: config.token });
  } catch (error) { fail(error); }

  const onHttp = event => {
    const { data } = event;
    if (data?.kind === 'tabpilot-connected') { api.workerVersion = data.version; return; }
    if (data?.kind !== 'tabpilot-http' || data.session !== config.session || !event.ports[0]) return;
    const channel = event.ports[0];
    waiting.set(data.id, channel);
    channel.onmessage = ({ data: reply }) => {
      try { if (['ack', 'cancel'].includes(reply.kind)) send({ kind: reply.kind, id: data.id }); } catch { /* Disconnected. */ }
    };
    void ready.then(() => send({ kind: 'http', id: data.id, port: data.port, path: data.path, method: data.method, headers: data.headers, body: data.body ? encode(new Uint8Array(data.body)) : undefined }))
      .catch(error => { channel.postMessage({ kind: 'error', error: error.message }); waiting.delete(data.id); channel.close(); });
  };
  let workerChannel;
  function registerWorker() {
    if (!navigator.serviceWorker.controller) return;
    workerChannel?.close();
    const channel = new MessageChannel();
    workerChannel = channel.port1; workerChannel.onmessage = onHttp;
    navigator.serviceWorker.controller.postMessage({ kind: 'tabpilot-route', session: config.session, port: portNumber }, [channel.port2]);
  }
  registerWorker();
  navigator.serviceWorker.addEventListener('controllerchange', registerWorker);

  // Rewrite guest loopback URLs while leaving browser fetch/XHR semantics intact.
  function mapHttp(value) {
    const url = new URL(value, location.href);
    if (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return new URL(route(Number(url.port || (url.protocol === 'https:' ? 443 : 80)), url.pathname + url.search + url.hash), location.origin).href;
    return url.href;
  }
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (input instanceof Request) { const mapped = mapHttp(input.url); return nativeFetch(mapped === input.url ? input : new Request(mapped, input), init); }
    return nativeFetch(mapHttp(String(input)), init);
  };
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, ...args) { return nativeOpen.call(this, method, mapHttp(String(url)), ...args); };

  const NativeWS = window.WebSocket;
  function wsTarget(value) {
    const url = new URL(String(value), location.href);
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol)) throw new DOMException('Invalid WebSocket URL', 'SyntaxError');
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return { port: Number(url.port || (['https:', 'wss:'].includes(url.protocol) ? 443 : 80)), path: url.pathname + url.search, url: url.href };
    if (url.host !== location.host) return null;
    const match = routeRE.exec(url.pathname);
    if (match && match[1] !== config.session) throw new DOMException('Different preview session', 'SecurityError');
    return { port: match ? Number(match[2]) : portNumber, path: (match?.[3] || url.pathname) + url.search, url: url.href };
  }
  class PreviewSocket extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
    readyState = 0; protocol = ''; extensions = ''; binaryType = 'blob'; bufferedAmount = 0;
    constructor(target, protocols = []) {
      super(); this.url = target.url; this.id = crypto.randomUUID(); this.queue = Promise.resolve(); sockets.set(this.id, this);
      this.timer = setTimeout(() => this.receive({ kind: 'error', error: 'WebSocket connection timed out' }), 160000);
      void ready.then(() => send({ kind: 'ws-open', id: this.id, port: target.port, path: target.path, protocols: typeof protocols === 'string' ? [protocols] : protocols })).catch(error => this.receive({ kind: 'error', error: error.message }));
    }
    emit(event) { this.dispatchEvent(event); this['on' + event.type]?.call(this, event); }
    receive(message) {
      if (this.readyState === 3) return;
      if (message.kind === 'ws-open') { clearTimeout(this.timer); this.readyState = 1; this.protocol = message.protocol; this.emit(new Event('open')); }
      else if (message.kind === 'ws-data') { const bytes = message.binary ? decode(message.data) : null; this.emit(new MessageEvent('message', { data: bytes ? (this.binaryType === 'arraybuffer' ? bytes.buffer : new Blob([bytes])) : message.data })); }
      else if (['ws-closed', 'ws-error', 'error'].includes(message.kind)) {
        clearTimeout(this.timer); this.readyState = 3; sockets.delete(this.id);
        if (message.kind !== 'ws-closed') this.emit(new Event('error'));
        this.emit(new CloseEvent('close', { code: message.code || 1006, reason: message.reason || '', wasClean: !!message.clean }));
      }
    }
    send(value) {
      if (this.readyState === 0) throw new DOMException('WebSocket is connecting', 'InvalidStateError');
      if (this.readyState !== 1) return;
      const size = typeof value === 'string' ? new TextEncoder().encode(value).length : value instanceof Blob ? value.size : value.byteLength;
      if (size > 4 * 1024 * 1024 || this.bufferedAmount + size > 4 * 1024 * 1024) throw new RangeError('WebSocket send exceeds 4 MiB');
      this.bufferedAmount += size;
      this.queue = this.queue.then(async () => {
        const binary = typeof value !== 'string';
        const bytes = binary ? new Uint8Array(value instanceof Blob ? await value.arrayBuffer() : ArrayBuffer.isView(value) ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value) : null;
        send({ kind: 'ws-data', id: this.id, data: binary ? encode(bytes) : value, binary });
      }).catch(() => this.receive({ kind: 'error' })).finally(() => { this.bufferedAmount -= size; });
    }
    close(code = 1000, reason = '') {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      void this.queue.then(() => send({ kind: 'ws-close', id: this.id, code, reason }));
    }
  }
  function WebSocketBridge(url, protocols) { const target = wsTarget(url); return target ? new PreviewSocket(target, protocols) : new NativeWS(url, protocols); }
  WebSocketBridge.prototype = PreviewSocket.prototype;
  for (const name of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WebSocketBridge[name] = PreviewSocket[name];
  window.WebSocket = WebSocketBridge;
  if (here) {
    const mapNavigation = value => {
      const url = new URL(mapHttp(value));
      if (url.origin === location.origin && !routeRE.test(url.pathname)) return route(portNumber, url.pathname + url.search + url.hash);
      return url.href;
    };
    document.addEventListener('click', event => { const link = event.target.closest?.('a[href]'); if (link && !event.defaultPrevented) link.href = mapNavigation(link.href); }, true);
    document.addEventListener('submit', event => { event.target.action = mapNavigation(event.target.action); }, true);
    for (const name of ['pushState', 'replaceState']) { const native = history[name].bind(history); history[name] = (state, unused, url) => native(state, unused, url == null ? url : mapNavigation(url)); }
  }
  const heartbeat = setInterval(() => { registerWorker(); try { send({ kind: 'ping' }); } catch { /* Disconnected. */ } }, 20000);
  addEventListener('pagehide', () => { stopped = true; clearInterval(heartbeat); connection?.disconnect(); });
  void api;
})();
