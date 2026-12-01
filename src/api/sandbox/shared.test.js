import { describe, expect, it } from 'vitest';
import { normalizeSandboxSettings, validateSandboxOperation, sandboxTimeoutMs } from './shared';

describe('sandbox input boundaries', () => {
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
