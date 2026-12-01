// @vitest-environment node
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { buildSandboxAssets, extractWorkers } from './sandbox-assets.mjs';

describe('pinned unkernel CSP adapter', () => {
  it('extracts the actual package workers including the nested CPU worker', async () => {
    const require = createRequire(import.meta.url);
    const source = await readFile(require.resolve('unkernel/web'), 'utf8');
    const result = extractWorkers(source);
    expect([...result.workers.keys()].sort()).toEqual(['cpu', 'wasi', 'web']);
    expect(result.source).not.toContain('inlineWorkerUrl("/*unkernel-worker:');
    expect(result.workers.get('web')).toContain("new URL('./cpu.js', import.meta.url)");
    expect(result.workers.get('web')).not.toContain('/*unkernel-worker:webcpu*/');
  });
  it('fails closed when the upstream worker layout changes', () => {
    expect(() => extractWorkers('export const changed = true;')).toThrow('expected exactly 3');
  });
  it('bundles executable assets without downloading or bundling distro data', async () => {
    const out = await mkdtemp(join(tmpdir(), 'sandbox-assets-'));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => { throw new Error('Build must not download images'); };
    try {
      await buildSandboxAssets(out);
      expect((await stat(join(out, 'sandbox/unkernel.wasm'))).size).toBeGreaterThan(1000000);
      await expect(stat(join(out, 'sandbox/distros'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await readFile(join(out, 'sandbox/NOTICE.txt'), 'utf8')).toContain('debian.erofs');
    } finally { globalThis.fetch = originalFetch; await rm(out, { recursive: true, force: true }); }
  });
});
