import { describe, expect, it } from 'vitest';
import { normalizeSandboxSettings, validateSandboxOperation, sandboxTimeoutMs, sandboxNetBackend } from './shared';

describe('sandbox input boundaries', () => {
  it('accepts a VLESS+WS+TLS link in place of a Wisp URL and rejects unusable ones', () => {
    const uuid = '11111111-2222-3333-4444-555555555555';
    const link = `vless://${uuid}@proxy.example:443?type=ws&security=tls&path=%2Fws#node`;
    expect(normalizeSandboxSettings({ networkEnabled: true, wispUrl: link }).wispUrl).toBe(link);
    expect(sandboxNetBackend(link)).toEqual({ kind: 'vless', url: 'wss://proxy.example/ws', uuid, dns: 'fake' });
    expect(sandboxNetBackend('wss://proxy.example/wisp/')).toEqual({ kind: 'wisp', servers: 'wss://proxy.example/wisp/' });
    expect(() => normalizeSandboxSettings({ networkEnabled: true, wispUrl: link.replace('security=tls', 'security=none') })).toThrow('security=tls');
    expect(() => normalizeSandboxSettings({ networkEnabled: true, wispUrl: link.replace('type=ws', 'type=tcp') })).toThrow('Invalid VLESS link');
    expect(() => normalizeSandboxSettings({ networkEnabled: true, wispUrl: link.replace('security=tls', 'security=reality') })).toThrow('REALITY');
  });
  it('defaults to disabled and requires an explicit secure Wisp proxy', () => {
    expect(normalizeSandboxSettings()).toEqual({ enabled: false, networkEnabled: false, wispUrl: '', distro: 'alpine', memoryMiB: 256 });
    expect(() => normalizeSandboxSettings({ networkEnabled: true, wispUrl: 'https://example.com/' })).toThrow('wss://');
    expect(normalizeSandboxSettings({ networkEnabled: true, wispUrl: 'wss://proxy.example/wisp/' }).networkEnabled).toBe(true);
  });
  it('validates image and memory choices and migrates older settings', () => {
    expect(normalizeSandboxSettings({ enabled: true })).toMatchObject({ distro: 'alpine', memoryMiB: 256 });
    expect(normalizeSandboxSettings({ distro: 'debian', memoryMiB: 1024 })).toMatchObject({ distro: 'debian', memoryMiB: 1024 });
    expect(() => normalizeSandboxSettings({ distro: '../evil' })).toThrow('Alpine or Debian');
    expect(() => normalizeSandboxSettings({ memoryMiB: 999999 })).toThrow('memory');
  });
  it('rejects oversized content, relative paths and unreasonable timeouts before boot', () => {
    expect(() => validateSandboxOperation('write_file', { path: '/root/a', content: 'x'.repeat(1048577) })).toThrow('1 MiB');
    expect(() => validateSandboxOperation('read_file', { path: '../a' })).toThrow('absolute');
    expect(() => validateSandboxOperation('exec', { command: '' })).toThrow('command');
    expect(() => sandboxTimeoutMs(600001)).toThrow('600000');
    expect(sandboxTimeoutMs()).toBe(60000);
  });
});
