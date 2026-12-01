// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

it.each(['aB_12-cD34E', '11111111-1111-1111-1111-111111111111'])('serves navigation and root assets through a registered channel without waiting for document readiness (%s)', async session => {
  const handlers = {};
  const self = { location: new URL('https://sunwu51.github.io/TabPilot/preview/sw.js'), addEventListener: (name, fn) => { handlers[name] = fn; }, clients: new Proxy({}, { get() { throw new Error('Must not wait for document readiness'); } }) };
  runInNewContext(readFileSync(new URL('../../pages-preview/preview/sw.js', import.meta.url), 'utf8'), { self, URL, Response, Headers, ReadableStream, MessageChannel, crypto, setTimeout, clearTimeout, Uint8Array, TextDecoder, console });
  const channel = new MessageChannel();
  const uris = [];
  channel.port1.onmessage = ({ data, ports }) => {
    if (data.kind !== 'tabpilot-http') return;
    uris.push(data.path);
    const reply = ports[0];
    const html = data.path === '/';
    reply.postMessage({ kind: 'head', status: 200, headers: [['content-type', html ? 'text/html' : 'application/javascript']] });
    reply.postMessage({ kind: 'chunk', data: new TextEncoder().encode(html ? '<!doctype html><head><title>Guest</title></head>' : 'export const x=1').buffer });
    reply.postMessage({ kind: 'end' });
  };
  handlers.message({ source: { id: 'launcher' }, data: { kind: 'tabpilot-route', session, port: 8080 }, ports: [channel.port2] });
  let response;
  handlers.fetch({ request: new Request('https://sunwu51.github.io/TabPilot/preview/vm/' + session + '-8080/'), clientId: 'launcher', resultingClientId: 'document', respondWith: value => { response = value; } });
  const html = await (await response).text();
  expect(html).toContain('bridge.js');
  expect(html.indexOf('bridge.js')).toBeLessThan(html.indexOf('<title>'));
  handlers.fetch({ request: new Request('https://sunwu51.github.io/dep.js'), clientId: 'document', respondWith: value => { response = value; } });
  let completed = false; void response.then(() => { completed = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(completed).toBe(false);
  handlers.message({ source: { id: 'document' }, data: { kind: 'tabpilot-route', session, port: 8080 }, ports: [channel.port2] });
  expect(await (await response).text()).toBe('export const x=1');
  expect(uris).toEqual(['/', '/dep.js']);
  channel.port1.close(); channel.port2.close();
});
