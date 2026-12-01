// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { extractWorkers } from './sandbox-assets.mjs';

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
});
