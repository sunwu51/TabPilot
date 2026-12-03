import { describe, expect, it, vi } from 'vitest';
import { exportFile, importFile, validateUploadSize, listFiles, parseFileList } from './files';

const event = () => {
  const listeners = new Set();
  return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn), emit: value => { for (const fn of [...listeners]) fn(value); } };
};
function fixture() {
  const vm = { exec: vi.fn(), spawn: vi.fn() };
  const host = { boot: vi.fn(async () => vm), transfers: new Set(), touch: vi.fn() };
  const port = { onMessage: event(), onDisconnect: event(), postMessage: vi.fn(message => {
    if (message.kind === 'chunk') queueMicrotask(() => port.onMessage.emit({ kind: 'ack' }));
  }) };
  return { vm, host, port };
}

describe('sandbox file browser and export', () => {
  it('preserves unusual filenames and sorts directories before regular files', () => {
    expect(parseFileList(['/root', 'file', '3', 'a\n"$(whoami).zip', 'directory', '0', 'folder', ''].join('\0')).entries).toEqual([
      { name: 'folder', path: '/root/folder', type: 'directory', size: 0 },
      { name: 'a\n"$(whoami).zip', path: '/root/a\n"$(whoami).zip', type: 'file', size: 3 }
    ]);
  });
  it('passes directory paths as arguments rather than executable shell text', async () => {
    const { vm, host } = fixture();
    vm.exec.mockResolvedValue({ stdout: '/root\0', exitCode: 0 });
    await expect(listFiles(host, '/root/$(whoami)')).resolves.toEqual({ path: '/root', entries: [] });
    expect(vm.exec.mock.calls[0][1].at(-1)).toBe('/root/$(whoami)');
    expect(host.transfers.size).toBe(0);
    await expect(listFiles(host, '../root')).rejects.toThrow('absolute');
  });
  it('exports binary bytes intact with acknowledgments and cleans up the child', async () => {
    const { vm, host, port } = fixture();
    const process = {
      stdin: { close: vi.fn() }, close: vi.fn(async () => {}),
      stdout: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([0, 255, 128, 13, 10])); controller.close(); } }),
      stderr: new ReadableStream({ start(controller) { controller.close(); } }), ended: Promise.resolve({ type: 'exit', code: 0 })
    };
    vm.spawn.mockResolvedValue(process);
    await exportFile(host, port, '/root/test.zip', () => false);
    expect(port.postMessage).toHaveBeenCalledWith({ kind: 'chunk', data: 'AP+ADQo=' });
    expect(port.postMessage).toHaveBeenLastCalledWith({ kind: 'complete' });
    expect(vm.spawn.mock.calls[0][2].pty).toBe(false);
    expect(process.close).toHaveBeenCalled();
    expect(host.transfers.size).toBe(0);
  });
  it('does not report success for directories or unreadable files', async () => {
    const { vm, host, port } = fixture();
    vm.spawn.mockResolvedValue({ stdin: { close: vi.fn() }, close: vi.fn(async () => {}),
      stdout: new ReadableStream({ start(c) { c.close(); } }), stderr: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('Select a regular file')); c.close(); } }), ended: Promise.resolve({ type: 'exit', code: 1 }) });
    await expect(exportFile(host, port, '/root', () => false)).rejects.toThrow('regular file');
    expect(port.postMessage).not.toHaveBeenCalledWith({ kind: 'complete' });
    expect(host.transfers.size).toBe(0);
  });
});

describe('sandbox upload', () => {
  it('accepts exactly 512 MiB and rejects larger or invalid sizes before boot', async () => {
    expect(() => validateUploadSize(512 * 1024 * 1024)).not.toThrow();
    const { host, port } = fixture();
    for (const size of [512 * 1024 * 1024 + 1, -1, NaN, undefined]) {
      await expect(importFile(host, port, '/root/test', () => false, size)).rejects.toThrow('512 MiB');
    }
    expect(host.boot).not.toHaveBeenCalled();
  });
  it.each([0, 1])('streams binary data and only completes on successful publish (exit %s)', async code => {
    const { vm, host, port } = fixture();
    const chunks = [];
    let finish;
    const ended = new Promise(resolve => { finish = resolve; });
    vm.sync = vi.fn(async () => true);
    const process = {
      stdin: new WritableStream({ write(chunk) { chunks.push(chunk); }, close() { finish({ type: 'exit', code }); } }),
      stdout: new ReadableStream({ start(c) { c.close(); } }),
      stderr: new ReadableStream({ start(c) { if (code) c.enqueue(new TextEncoder().encode('File exists')); c.close(); } }),
      ended, close: vi.fn(async () => {})
    };
    vm.spawn.mockResolvedValue(process);
    let sent = false;
    port.postMessage.mockImplementation(message => {
      if (message.kind === 'ack') queueMicrotask(() => {
        port.onMessage.emit(sent ? { kind: 'end' } : { kind: 'chunk', data: 'AP+A' }); sent = true;
      });
    });
    const result = importFile(host, port, '/root/a$(whoami).zip', () => false, 3);
    if (code) await expect(result).rejects.toThrow('File exists');
    else await result;
    expect(chunks).toEqual([new Uint8Array([0, 255, 128])]);
    expect(vm.spawn.mock.calls[0][1].at(-1)).toBe('/root/a$(whoami).zip');
    expect(port.postMessage.mock.calls.some(([m]) => m.kind === 'complete')).toBe(!code);
    expect(vm.sync).toHaveBeenCalledTimes(code ? 0 : 1);
    expect(host.transfers.size).toBe(0);
    expect(process.close).toHaveBeenCalled();
  });
});
