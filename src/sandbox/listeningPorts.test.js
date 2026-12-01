import { describe, expect, it } from 'vitest';
import { parseListeningPorts } from './listeningPorts';
import { parsePreviewLocation, previewRoute, guestAddress } from './previewProtocol';

describe('automatic guest port discovery', () => {
  it('lists listening IPv4 and IPv6 sockets, merges bindings and ignores active connections', () => {
    const text = `  sl local_address rem_address st
  0: 0100007F:1F90 00000000:0000 0A
  1: 00000000:0BB8 00000000:0000 0A
  2: 0100007F:C001 0100007F:1F90 01
@ipv6
  0: 00000000000000000000000000000000:1F90 00000000000000000000000000000000:0000 0A
  1: 00000000000000000000000001000000:1455 00000000000000000000000000000000:0000 0A`;
    expect(parseListeningPorts(text)).toEqual([
      { port: 3000, bindings: [{ address: '0.0.0.0', family: 'IPv4' }] },
      { port: 5205, bindings: [{ address: '::1', family: 'IPv6' }] },
      { port: 8080, bindings: [{ address: '127.0.0.1', family: 'IPv4' }, { address: '::', family: 'IPv6' }] }
    ]);
  });
  it('preserves request paths and query strings in new and legacy preview links', () => {
    const hash = previewRoute(8080, '/api/users?page=2&sort=name');
    const route = parsePreviewLocation({ hash, search: '' });
    expect(route).toEqual({ port: 8080, path: '/api/users?page=2&sort=name' });
    expect(guestAddress(route.port, route.path).href).toBe('http://localhost:8080/api/users?page=2&sort=name');
    expect(parsePreviewLocation({ hash: '', search: '?port=8080&path=%2Fapi%3Fq%3D1' })).toEqual({ port: 8080, path: '/api?q=1' });
    expect(() => previewRoute(0)).toThrow();
  });
});
