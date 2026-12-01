import { afterEach, describe, expect, it, vi } from 'vitest';
import { SandboxController } from './controller';
import { SANDBOX_IDLE_MS, SANDBOX_DISK, sandboxDisk } from '../api/sandbox/shared';

function fixture() {
  let time = 100;
  const vm = {
    exec: vi.fn(async () => ({ stdout: 'ok', stderr: '', exitCode: 0, signal: null })),
    sync: vi.fn(async () => true), stop: vi.fn(async () => {})
  };
  const onIdle = vi.fn();
  const host = new SandboxController({ loadSdk: vi.fn(), assetUrl: value => value, now: () => time, onIdle });
  host.configure({ enabled: true });
  host.boot = vi.fn(async () => { host.vm = vm; host.state = 'running'; return vm; });
  return { host, vm, onIdle, advance: ms => { time += ms; } };
}

afterEach(() => { vi.useRealTimers(); });

it('retains the legacy Alpine disk and separates Debian disk identity from memory size', async () => {
  expect(sandboxDisk('alpine')).toEqual(SANDBOX_DISK);
  expect(sandboxDisk('debian').name).not.toBe(SANDBOX_DISK.name);
  const { host } = fixture();
  host.configure({ enabled: true, distro: 'debian', memoryMiB: 1024 });
  expect(host.status()).toMatchObject({ distro: 'Debian', memoryMiB: 1024 });
  await host.boot();
  expect(() => host.configure({ enabled: true, distro: 'debian', memoryMiB: 512 })).toThrow('Shut down');
  await host.shutdown();
  host.configure({ enabled: true, distro: 'debian', memoryMiB: 512 });
  expect(host.status().memoryMiB).toBe(512);
});

it('resets both distro disks and keeps active file transfers awake', async () => {
  const { host, advance, onIdle } = fixture();
  const resetDataDisk = vi.fn();
  host.sdk = { resetDataDisk };
  const transfer = { abort: vi.fn(), done: Promise.resolve() };
  host.transfers.add(transfer);
  advance(SANDBOX_IDLE_MS + 1);
  await host.checkIdle();
  expect(onIdle).not.toHaveBeenCalled();
  await host.shutdown({ destroy: true });
  expect(transfer.abort).toHaveBeenCalled();
  expect(resetDataDisk.mock.calls.map(([disk]) => disk.name)).toEqual(['unk-tabpilot-alpine', 'unk-tabpilot-debian']);
});

describe('sandbox task ownership and durability', () => {
  it('deduplicates retries and retains completed results independently of a page', async () => {
    const { host, vm } = fixture();
    host.submit('exec', { command: 'printf hello' }, 'same-request');
    host.submit('exec', { command: 'printf hello' }, 'same-request');
    await host.tasks.get('same-request').promise;
    expect(vm.exec).toHaveBeenCalledTimes(1);
    expect(vm.exec).toHaveBeenCalledWith('/bin/sh', ['-lc', 'printf hello'], expect.objectContaining({ user: 'root' }));
    expect(host.getTask('same-request').task).toMatchObject({ state: 'completed', result: { stdout: 'ok' } });
    expect(vm.sync).toHaveBeenCalled();
  });

  it('aborts the guest process on command timeout instead of only rejecting the caller', async () => {
    vi.useFakeTimers();
    const { host, vm } = fixture();
    let signal;
    vm.exec.mockImplementation((_file, _args, opts) => new Promise((_resolve, reject) => {
      signal = opts.signal;
      signal.addEventListener('abort', () => reject(new Error('ABORTED')));
    }));
    host.submit('exec', { command: 'sleep 60', timeoutMs: 100 }, 'timeout');
    await vi.advanceTimersByTimeAsync(101);
    await host.tasks.get('timeout').promise;
    expect(signal.aborted).toBe(true);
    expect(host.getTask('timeout').task).toMatchObject({ state: 'cancelled', code: 'SANDBOX_TIMEOUT' });
  });

  it('cancels a queued task before starting its command', async () => {
    const { host, vm } = fixture();
    host.submit('exec', { command: 'touch /root/file' }, 'cancel');
    host.cancel('cancel');
    await host.tasks.get('cancel').promise;
    expect(vm.exec).not.toHaveBeenCalled();
    expect(host.getTask('cancel').task.state).toBe('cancelled');
  });

  it('uses positional arguments and stdin for file paths and binary content', async () => {
    const { host, vm } = fixture();
    const path = '/root/$(touch surprise) " file';
    host.submit('write_file', { path, encoding: 'base64', content: 'AP+A' }, 'binary-write');
    await host.tasks.get('binary-write').promise;
    expect(vm.exec).toHaveBeenCalledWith('/bin/sh', ['-c', 'cat > "$1"', 'write-file', path], expect.objectContaining({ input: new Uint8Array([0, 255, 128]) }));
    vm.exec.mockResolvedValue({ stdout: new Uint8Array([0, 255, 128]), stderr: new Uint8Array(), exitCode: 0 });
    host.submit('read_file', { path, encoding: 'base64' }, 'binary-read');
    await host.tasks.get('binary-read').promise;
    expect(host.getTask('binary-read').task.result).toMatchObject({ content: 'AP+A', bytes: 3 });
  });

  it('does not report a command as durable when sync fails', async () => {
    const { host, vm } = fixture();
    vm.sync.mockResolvedValue(false);
    host.submit('exec', { command: 'echo data > /root/file' }, 'sync-failure');
    await host.tasks.get('sync-failure').promise;
    expect(host.getTask('sync-failure').task).toMatchObject({ state: 'failed', error: 'Command finished but disk sync failed' });
    await expect(host.shutdown()).rejects.toThrow('Disk sync failed');
    expect(vm.stop).not.toHaveBeenCalled();
  });

  it('does not shut down with an active terminal or task, and rechecks idle state', async () => {
    const { host, onIdle, advance } = fixture();
    advance(SANDBOX_IDLE_MS + 1);
    const port = {};
    host.ports.add(port);
    await host.checkIdle();
    expect(onIdle).not.toHaveBeenCalled();
    host.detach(port);
    await host.shutdown({ idle: true });
    expect(host.state).toBe('stopped');
    advance(SANDBOX_IDLE_MS + 1);
    await host.checkIdle();
    expect(onIdle).toHaveBeenCalledOnce();
    host.submit('exec', { command: 'true' }, 'active');
    expect(await host.shutdown({ idle: true })).toEqual({ busy: true });
    await host.tasks.get('active').promise;
  });

  it('bounds retained results and refuses execution while disabled', async () => {
    const { host } = fixture();
    for (let i = 0; i < 25; i++) {
      host.submit('exec', { command: 'true' }, `task-${i}`);
      await host.tasks.get(`task-${i}`).promise;
    }
    expect(host.tasks.size).toBe(20);
    expect(() => host.getTask('task-0')).toThrow('not found');
    await host.shutdown();
    host.configure({ enabled: false });
    expect(() => host.submit('exec', { command: 'true' }, 'disabled')).toThrow('disabled');
  });
});

it('keeps preview connections awake and closes them on manual shutdown', async () => {
  const { host, advance, onIdle } = fixture();
  const lease = { abort: vi.fn() };
  host.previews.add(lease);
  advance(SANDBOX_IDLE_MS + 1);
  await host.checkIdle();
  expect(onIdle).not.toHaveBeenCalled();
  expect(await host.shutdown({ idle: true })).toEqual({ busy: true });
  await host.shutdown();
  expect(lease.abort).toHaveBeenCalled();
  expect(host.previews.size).toBe(0);
});

it('does not wake or refresh idle activity while scanning ports', async () => {
  const { host, vm, advance, onIdle } = fixture();
  expect(await host.scanPorts()).toEqual({ ports: [] });
  expect(host.boot).not.toHaveBeenCalled();
  host.vm = vm;
  host.state = 'running';
  vm.exec.mockResolvedValue({ stdout: '0: 0100007F:1F90 00000000:0000 0A\n', exitCode: 0 });
  const previousActivity = host.lastActivity;
  const [first, second] = await Promise.all([host.scanPorts(), host.scanPorts()]);
  expect(first.ports[0].port).toBe(8080);
  expect(second).toEqual(first);
  expect(vm.exec).toHaveBeenCalledTimes(1);
  expect(host.lastActivity).toBe(previousActivity);
  advance(SANDBOX_IDLE_MS + 1);
  await host.checkIdle();
  expect(onIdle).toHaveBeenCalled();
});
