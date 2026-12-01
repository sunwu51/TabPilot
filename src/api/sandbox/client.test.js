import { afterEach, expect, it, vi } from 'vitest';
import { runSandboxOperation } from './client';

afterEach(() => vi.unstubAllGlobals());

it('returns real preview links and distinguishes browser access from guest localhost', async () => {
  const base = 'chrome-extension://test/';
  vi.stubGlobal('chrome', { runtime: {
    getURL: path => base + path,
    sendMessage: async ({ action }) => ({
      submit: { task: { state: 'queued' } },
      task: { task: { state: 'completed', result: { exitCode: 0, stdout: 'ready' } } },
      ports: { ports: [{ port: 8080, bindings: [{ family: 'IPv4', address: '0.0.0.0' }] }] }
    })[action]
  } });
  const result = await runSandboxOperation('exec', { command: 'echo ready' });
  expect(result).toMatchObject({ exitCode: 0, stdout: 'ready',
    previewUrlTemplate: base + 'sandbox-preview.html#/PORT/',
    listeningPorts: [{ port: 8080, previewUrl: base + 'sandbox-preview.html#/8080/' }] });
  expect(result.accessNote).toContain('not a public Internet URL');
});
