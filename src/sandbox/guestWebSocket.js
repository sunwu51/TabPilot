import { guestAddress, PREVIEW_LIMIT, PREVIEW_TIMEOUT } from './previewProtocol';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function join(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export async function bridgeGuestWebSocket(vm, port, request, channel, signal) {
  const url = guestAddress(port, request.path);
  const protocols = request.protocols ?? [];
  if (!Array.isArray(protocols) || protocols.length > 16 || protocols.some(p => typeof p !== 'string' || p.length > 128 || !token.test(p))) throw new Error('Invalid WebSocket protocols');
  const socket = await vm.connect(port, { timeout: PREVIEW_TIMEOUT, signal });
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  let closed = false;
  let opening = true;
  let queued = 0;
  const abort = () => { closed = true; void socket.close().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, PREVIEW_TIMEOUT);
  if (signal.aborted) abort();

  async function send(opcode, payload) {
    const size = payload.length;
    if (size > PREVIEW_LIMIT || queued + size > PREVIEW_LIMIT) throw new Error('WebSocket send limit exceeded');
    const head = size < 126 ? 2 : size < 65536 ? 4 : 10;
    const frame = new Uint8Array(head + 4 + size);
    const view = new DataView(frame.buffer);
    frame[0] = 128 | opcode;
    frame[1] = 128 | (head === 2 ? size : head === 4 ? 126 : 127);
    if (head === 4) view.setUint16(2, size);
    if (head === 10) view.setUint32(6, size);
    const mask = crypto.getRandomValues(new Uint8Array(4));
    frame.set(mask, head);
    for (let i = 0; i < size; i++) frame[head + 4 + i] = payload[i] ^ mask[i % 4];
    queued += size;
    try { await writer.write(frame); } finally { queued -= size; }
  }

  channel.onMessage.addListener(message => {
    if (closed) return;
    if (opening) { if (message.kind === 'close') abort(); return; }
    if (message.kind === 'data' && typeof message.data === 'string') {
      try {
        if (message.data.length > PREVIEW_LIMIT * 1.4) throw new Error('Message too large');
        const data = message.binary ? Uint8Array.from(atob(message.data), c => c.charCodeAt(0)) : enc.encode(message.data);
        void send(message.binary ? 2 : 1, data).catch(abort);
      } catch { abort(); }
    } else if (message.kind === 'close') {
      const reason = enc.encode(String(message.reason || ''));
      if (reason.length > 123 || !(message.code === 1000 || Number.isInteger(message.code) && message.code >= 3000 && message.code <= 4999)) { abort(); return; }
      const data = new Uint8Array(2 + reason.length);
      new DataView(data.buffer).setUint16(0, message.code);
      data.set(reason, 2);
      void send(8, data).then(() => setTimeout(abort, 1000), abort);
    }
  });

  try {
    const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const expected = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-1', enc.encode(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')))));
    const path = url.pathname + url.search;
    await writer.write(enc.encode(`GET ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nOrigin: http://localhost:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n${protocols.length ? 'Sec-WebSocket-Protocol: ' + protocols.join(', ') + '\r\n' : ''}\r\n`));
    let buffer = new Uint8Array();
    let fragmented = null;
    for (; !closed;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = join(buffer, value);
      if (opening) {
        const end = buffer.findIndex((byte, i) => byte === 13 && buffer[i+1] === 10 && buffer[i+2] === 13 && buffer[i+3] === 10);
        if (end < 0) {
          if (buffer.length > 16384) throw new Error('WebSocket handshake too large');
          continue;
        }
        if (end > 16384) throw new Error('WebSocket handshake too large');
        const [status, ...lines] = dec.decode(buffer.subarray(0, end)).split('\r\n');
        const headers = new Headers(lines.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
        const protocol = headers.get('sec-websocket-protocol') || '';
        if (!/^HTTP\/1\.[01] 101(?: |$)/.test(status) || headers.get('sec-websocket-accept') !== expected ||
            headers.get('upgrade')?.toLowerCase() !== 'websocket' || !headers.get('connection')?.toLowerCase().split(/\s*,\s*/).includes('upgrade') ||
            headers.has('sec-websocket-extensions') || (protocol && !protocols.includes(protocol))) throw new Error('Guest WebSocket upgrade failed');
        buffer = buffer.subarray(end + 4);
        opening = false;
        clearTimeout(timer);
        channel.postMessage({ kind: 'open', protocol });
      }
      while (buffer.length >= 2 && !closed) {
        const fin = !!(buffer[0] & 128);
        const opcode = buffer[0] & 15;
        if (buffer[0] & 112 || buffer[1] & 128) throw new Error('Invalid guest WebSocket frame');
        let size = buffer[1];
        const head = size === 126 ? 4 : size === 127 ? 10 : 2;
        if (buffer.length < head) break;
        const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        if (head === 4) size = view.getUint16(2);
        if (head === 10) size = view.getUint32(2) ? Infinity : view.getUint32(6);
        if (size > PREVIEW_LIMIT || (opcode >= 8 && (!fin || size > 125))) throw new Error('Invalid guest WebSocket frame size');
        if (buffer.length < head + size) break;
        const data = buffer.subarray(head, head + size);
        buffer = buffer.subarray(head + size);
        if (opcode === 8) {
          if (data.length === 1) throw new Error('Invalid WebSocket close frame');
          await send(8, data);
          channel.postMessage({ kind: 'closed', code: data.length ? (data[0] << 8) | data[1] : 1005, reason: dec.decode(data.subarray(2)), clean: true });
          closed = true;
        } else if (opcode === 9) await send(10, data);
        else if (opcode !== 10) {
          if (![0, 1, 2].includes(opcode) || (opcode === 0) !== !!fragmented) throw new Error('Invalid guest WebSocket fragments');
          fragmented ??= { opcode, parts: [], size: 0 };
          fragmented.size += data.length;
          if (fragmented.size > PREVIEW_LIMIT || fragmented.parts.length >= 4096) throw new Error('Guest WebSocket message too large');
          fragmented.parts.push(data);
          if (fin) {
            const bytes = new Uint8Array(fragmented.size);
            let offset = 0;
            for (const part of fragmented.parts) { bytes.set(part, offset); offset += part.length; }
            const binary = fragmented.opcode === 2;
            let payload = '';
            if (binary) {
              for (let i = 0; i < bytes.length; i += 8192) payload += String.fromCharCode(...bytes.subarray(i, i + 8192));
              payload = btoa(payload);
            } else payload = dec.decode(bytes);
            channel.postMessage({ kind: 'data', data: payload, binary });
            fragmented = null;
          }
        }
      }
    }
    if (!closed) throw new Error('Guest WebSocket disconnected');
    if (opening && !signal.aborted) throw new Error('Guest WebSocket handshake timed out');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {});
    writer.releaseLock();
    await socket.close().catch(() => {});
  }
}
