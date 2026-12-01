// Serialized into an opaque-origin guest document. No extension APIs or management access.
export function previewShim({ port, token, path = '/' }) {
  const map = value => {
    const url = new URL(value, 'http://localhost:' + port + path);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || Number(url.port || 80) !== port || !['http:', 'https:'].includes(url.protocol)) throw new TypeError('Preview requests must target the current guest port');
    return url;
  };
  const navigate = value => {
    const mapped = map(value);
    parent.postMessage({ type: 'sandbox-navigate', token, path: mapped.pathname + mapped.search + mapped.hash }, '*');
  };
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0) return;
    event.preventDefault();
    navigate(link.getAttribute('href'));
  });
  document.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.method.toLowerCase() !== 'get') return;
    const url = new URL(map(form.getAttribute('action') || path));
    url.search = new URLSearchParams(new FormData(form)).toString();
    navigate(url.href);
  });
  window.fetch = async (input, init = {}) => {
    const request = new Request(input instanceof Request ? input : map(String(input)).href, init);
    const url = map(request.url);
    if (request.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const body = ['GET', 'HEAD'].includes(request.method) ? null : await request.arrayBuffer();
    if (body?.byteLength > 4 * 1024 * 1024) throw new TypeError('Preview request exceeds 4 MiB');
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const cancel = () => { clearTimeout(timer); channel.port1.close(); reject(new DOMException('Aborted', 'AbortError')); };
      const timer = setTimeout(() => { channel.port1.close(); reject(new TypeError('Preview HTTP timed out')); }, 160000);
      request.signal.addEventListener('abort', cancel, { once: true });
      channel.port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        request.signal.removeEventListener('abort', cancel);
        channel.port1.close();
        if (data.error) reject(new TypeError(data.error));
        else resolve(new Response([204, 205, 304].includes(data.status) || request.method === 'HEAD' ? null : data.body, { status: data.status, headers: data.headers }));
      };
      parent.postMessage({ type: 'sandbox-http', token, path: url.pathname + url.search, method: request.method, headers: [...request.headers], body }, '*', [channel.port2]);
    });
  };
  // Common asynchronous XHR consumers (including Axios) share the same HTTP broker.
  class GuestXHR extends EventTarget {
    readyState = 0; status = 0; statusText = ''; responseType = ''; response = null; responseText = ''; timeout = 0; withCredentials = false; upload = new EventTarget();
    emit(type) { const event = new Event(type); this.dispatchEvent(event); this['on' + type]?.call(this, event); }
    open(method, url, async = true) { if (!async) throw new Error('Synchronous preview XHR is unavailable'); this.method = method; this.url = map(url).href; this.headers = new Headers(); this.readyState = 1; this.emit('readystatechange'); }
    setRequestHeader(key, value) { this.headers.append(key, value); }
    getResponseHeader(key) { return this.responseHeaders?.get(key) ?? null; }
    getAllResponseHeaders() { return [...(this.responseHeaders || [])].map(([k,v]) => k + ': ' + v).join('\r\n'); }
    abort() { this.abortController?.abort(); }
    overrideMimeType() {}
    async send(body = null) {
      this.abortController = new AbortController();
      const timer = this.timeout ? setTimeout(() => this.abortController.abort(), this.timeout) : null;
      try {
        const response = await fetch(this.url, { method: this.method, headers: this.headers, body, signal: this.abortController.signal });
        this.status = response.status; this.statusText = response.statusText; this.responseHeaders = response.headers; this.readyState = 2; this.emit('readystatechange');
        if (this.responseType === 'arraybuffer') this.response = await response.arrayBuffer();
        else if (this.responseType === 'blob') this.response = await response.blob();
        else { this.responseText = await response.text(); this.response = this.responseType === 'json' ? JSON.parse(this.responseText) : this.responseText; }
        this.readyState = 4; this.emit('readystatechange'); this.emit('load');
      } catch (error) { this.readyState = 4; this.emit('readystatechange'); this.emit(error.name === 'AbortError' ? 'abort' : 'error'); }
      finally { clearTimeout(timer); this.emit('loadend'); }
    }
  }
  window.XMLHttpRequest = GuestXHR;
  class GuestWebSocket extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
    readyState = 0; binaryType = 'blob'; bufferedAmount = 0; extensions = ''; protocol = '';
    constructor(url, protocols = []) {
      super();
      const target = new URL(url, 'ws://localhost:' + port + path);
      if (!['ws:', 'wss:'].includes(target.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || Number(target.port || (target.protocol === 'wss:' ? 443 : 80)) !== port) throw new DOMException('Only this guest port is allowed', 'SecurityError');
      this.url = target.href;
      const channel = new MessageChannel();
      this.channel = channel.port1;
      this.queue = Promise.resolve();
      channel.port1.onmessage = ({ data }) => {
        if (data.kind === 'open') { this.protocol = data.protocol; this.readyState = 1; this.emit(new Event('open')); }
        if (data.kind === 'data') {
          const bytes = data.binary ? Uint8Array.from(atob(data.data), c => c.charCodeAt(0)) : null;
          this.emit(new MessageEvent('message', { data: bytes ? (this.binaryType === 'arraybuffer' ? bytes.buffer : new Blob([bytes])) : data.data }));
        }
        if (data.kind === 'closed' || data.kind === 'error') {
          if (this.readyState === 3) return;
          this.readyState = 3;
          if (data.kind === 'error') this.emit(new Event('error'));
          this.emit(new CloseEvent('close', { code: data.code || 1006, reason: data.reason || '', wasClean: !!data.clean }));
          channel.port1.close();
        }
      };
      parent.postMessage({ type: 'sandbox-ws', token, path: target.pathname + target.search, protocols: typeof protocols === 'string' ? [protocols] : protocols }, '*', [channel.port2]);
    }
    emit(event) { this.dispatchEvent(event); this['on' + event.type]?.call(this, event); }
    send(value) {
      if (this.readyState === 0) throw new DOMException('WebSocket is connecting', 'InvalidStateError');
      if (this.readyState !== 1) return;
      const binary = typeof value !== 'string';
      this.queue = this.queue.then(async () => {
        const bytes = binary ? new Uint8Array(value instanceof Blob ? await value.arrayBuffer() : ArrayBuffer.isView(value) ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value) : null;
        if ((bytes?.length || value.length) > 4 * 1024 * 1024) { this.close(1000, 'Message too large'); return; }
        let data = value;
        if (bytes) { data = ''; for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192)); data = btoa(data); }
        this.channel.postMessage({ kind: 'data', data, binary });
      });
    }
    close(code = 1000, reason = '') {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      this.channel.postMessage({ kind: 'close', code, reason });
    }
  }
  window.WebSocket = GuestWebSocket;
}
