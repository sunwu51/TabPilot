// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { isPagesSender, pagesLaunchUrl, PAGES_PREVIEW_URL } from './pagesProtocol';
import { attachPagesPreview, streamHttp } from './pagesHost';

it('restricts external connections to preview documents', () => {
  expect(isPagesSender({ url: PAGES_PREVIEW_URL + 'vm/test', frameId: 0 })).toBe(true);
  for (const url of ['https://evil.example/', 'https://sunwu51.github.io/TabPilot/preview-evil/', 'http://sunwu51.github.io/TabPilot/preview/']) expect(isPagesSender({ url, frameId: 0 })).toBe(false);
  // Embedded previews (the WebIDE page) connect from a child frame.
  expect(isPagesSender({ url: PAGES_PREVIEW_URL, frameId: 1 })).toBe(true);
  const link = new URL(pagesLaunchUrl('extension', { id: 'id', token: 'secret' }, 8080, '/a?x=1'));
  expect(link.search).toBe('?v=6');
  expect(new URLSearchParams(link.hash.slice(1)).get('path')).toBe('/a?x=1');
  expect(() => pagesLaunchUrl('extension', {}, 0)).toThrow();
});

it('streams binary HTTP preserving guest URI and stripping browser credentials', async () => {
  const vm = { fetch: vi.fn(async () => new Response(new Uint8Array([0, 255, 128]), { headers: { 'set-cookie': 'secret', 'content-type': 'image/png' } })) };
  const state = { abort: new AbortController() }, messages = [];
  await streamHttp(vm, { port: 8080, path: '/a?x=1', method: 'POST', headers: [['cookie', 'browser-secret'], ['authorization', 'guest-auth']], body: 'AP+A' }, state, message => {
    messages.push(message);
    if (message.kind === 'chunk') queueMicrotask(() => state.ack());
  });
  const [url, init] = vm.fetch.mock.calls[0];
  expect(url).toBe('http://localhost:8080/a?x=1');
  expect(init.headers.has('cookie')).toBe(false);
  expect(init.headers.get('authorization')).toBe('guest-auth');
  expect([...init.body]).toEqual([0, 255, 128]);
  expect(messages.map(message => message.kind)).toEqual(['head', 'chunk', 'end']);
  expect(messages[0].headers.some(([name]) => name === 'set-cookie')).toBe(false);
  expect(messages[1].data).toBe('AP+A');
});

it('manual shutdown cancels active requests even when local disconnect emits no event', async () => {
  let listener, signal;
  const port = { onMessage: { addListener: fn => { listener = fn; } }, onDisconnect: { addListener: vi.fn() }, postMessage: vi.fn(), disconnect: vi.fn() };
  const host = { previews: new Set(), touch: vi.fn(), boot: async () => ({ fetch: (_url, init) => { signal = init.signal; return new Promise(() => {}); } }) };
  attachPagesPreview(host, port);
  listener({ kind: 'http', id: 'request', port: 8080, path: '/', method: 'GET' });
  await new Promise(resolve => setTimeout(resolve, 0));
  [...host.previews][0].abort();
  expect(signal.aborted).toBe(true);
  expect(host.previews.size).toBe(0);
  expect(port.disconnect).toHaveBeenCalledOnce();
});
