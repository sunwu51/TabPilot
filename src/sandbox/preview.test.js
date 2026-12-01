// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { guestAddress, PREVIEW_LIMIT } from './previewProtocol';
import { guestHttp } from './previewHttp';
import { base64ToBytes } from '../api/sandbox/shared';

function hostWith(response) {
  const vm = { fetch: vi.fn(async () => response) };
  const host = { previews: new Set(), touch: vi.fn(), boot: vi.fn(async () => vm) };
  return { host, vm };
}

describe('guest HTTP port forwarding', () => {
  it('rejects invalid ports and injected request lines before opening a socket', () => {
    for (const port of [0, 65536, '8080', NaN]) expect(() => guestAddress(port)).toThrow();
    for (const path of ['http://example.com/', '/\r\nHost: evil', '/foo bar']) expect(() => guestAddress(8080, path)).toThrow();
    expect(guestAddress(80).port).toBe('');
    expect(guestAddress(8080, '//example.com/foo').origin).toBe('http://localhost:8080');
  });
  it('preserves binary bodies while stripping browser credentials and proxy headers', async () => {
    const { host, vm } = hostWith(new Response(new Uint8Array([0, 255, 128]), { headers: { 'content-type': 'image/png' } }));
    const result = await guestHttp(host, { port: 8080, path: '/upload?a=1', method: 'POST', headers: [['cookie', 'secret'], ['origin', 'chrome-extension://test'], ['authorization', 'Bearer guest-token'], ['content-type', 'application/octet-stream']], body: 'AP+A' });
    expect([...base64ToBytes(result.body)]).toEqual([0, 255, 128]);
    const [url, init] = vm.fetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/upload?a=1');
    expect(init.headers.has('cookie')).toBe(false);
    expect(init.headers.has('origin')).toBe(false);
    expect(init.headers.get('authorization')).toBe('Bearer guest-token');
    expect([...init.body]).toEqual([0, 255, 128]);
    expect(host.previews.size).toBe(0);
  });
  it('limits response size and releases leases on failure', async () => {
    const { host } = hostWith(new Response(new Uint8Array(PREVIEW_LIMIT + 1)));
    await expect(guestHttp(host, { port: 8080, path: '/', method: 'GET' })).rejects.toThrow('4 MiB');
    expect(host.previews.size).toBe(0);
  });
  it('aborts pending guest HTTP work at the preview deadline', async () => {
    vi.useFakeTimers();
    const { host, vm } = hostWith(null);
    vm.fetch.mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const assertion = expect(guestHttp(host, { port: 8080, path: '/', method: 'GET' })).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(host.previews.size).toBe(0);
    vi.useRealTimers();
  });
});
