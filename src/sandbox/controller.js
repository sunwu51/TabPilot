import { loadDistroImage } from './images';
import { parseListeningPorts } from './listeningPorts';
import { ExecJob } from './jobs';
import {
  SANDBOX_DEFAULT_SETTINGS, SANDBOX_DISTROS, sandboxDisk, SANDBOX_IDLE_MS, SANDBOX_BOOT_TIMEOUT_MS, SANDBOX_IMAGE_TIMEOUT_MS,
  SANDBOX_MAX_FILE_BYTES, SANDBOX_SKILLS_DIR, SANDBOX_SKILLS_SCAN_SCRIPT, SANDBOX_MAX_OUTPUT_BYTES, normalizeSandboxSettings, sandboxNetBackend,
  sandboxTimeoutMs, sandboxWaitMs, validateSandboxOperation, base64ToBytes, bytesToBase64
} from '../api/sandbox/shared';

const TASK_LIMIT = 20;
const ACTIVE_LIMIT = 4;
const JOB_RETAIN_LIMIT = 16;
const JOB_RUNNING_LIMIT = 8;

// The controller lives only in the offscreen document. No privileged extension APIs here.
export class SandboxController {
  constructor({ loadSdk, assetUrl, locks = navigator.locks, now = () => Date.now(), onIdle = () => {} }) {
    Object.assign(this, { loadSdk, assetUrl, locks, now, onIdle });
    this.settings = { ...SANDBOX_DEFAULT_SETTINGS };
    this.state = 'stopped';
    this.tasks = new Map();
    this.jobs = new Map();
    this.ports = new Set();
    this.previews = new Set();
    this.transfers = new Set();
    this.lastActivity = now();
    this.terminalHistory = '';
    this.progress = null;
  }

  configure(settings) {
    const next = normalizeSandboxSettings(settings);
    if ((this.vm || this.booting || this.stopping) && JSON.stringify(next) !== JSON.stringify(this.settings)) throw new Error('Shut down before changing sandbox settings');
    this.settings = next;
    return { ready: true };
  }

  touch() { this.lastActivity = this.now(); }
  runningJobs() { return [...this.jobs.values()].filter(job => !job.finished); }
  activeTasks() { return [...this.tasks.values()].filter(task => ['queued', 'running'].includes(task.state)); }
  status() {
    return {
      state: this.state, error: this.error, progress: this.progress,
      activeTasks: this.activeTasks().length, runningJobs: this.runningJobs().length, terminals: this.ports.size, previews: this.previews.size, transfers: this.transfers.size,
      memoryMiB: this.settings.memoryMiB, diskLimitBytes: 2 * 1024 ** 3, distro: SANDBOX_DISTROS[this.settings.distro],
      lastActivity: this.lastActivity,
      tasks: [...this.tasks.values()].map(task => this.taskInfo(task, false)),
      jobs: [...this.jobs.values()].map(job => job.info())
    };
  }
  taskInfo(task, includeResult = true) {
    const { requestId, operation, state, startedAt, finishedAt, error, code, result } = task;
    return { requestId, operation, state, startedAt, finishedAt, error, code, ...(includeResult ? { result } : {}) };
  }

  async scanPorts() {
    // A monitoring poll must not boot or keep an otherwise idle VM awake.
    if (!this.vm || this.state !== 'running' || this.stopping) return { ports: [] };
    if (!this.portScan) {
      const vm = this.vm;
      this.portScan = (async () => {
        const result = await vm.exec('/bin/sh', ['-c', 'cat /proc/net/tcp; echo @ipv6; cat /proc/net/tcp6 2>/dev/null || true'], { user: 'root', timeout: 3000, maxBuffer: 256 * 1024 });
        if (this.vm !== vm || this.stopping) return { ports: [] };
        return { ports: parseListeningPorts(result.stdout) };
      })().finally(() => { this.portScan = null; });
    }
    return this.portScan;
  }

  async acquireDiskLock() {
    const disk = sandboxDisk(this.settings.distro);
    let ready, fail;
    const acquired = new Promise((resolve, reject) => { ready = resolve; fail = reject; });
    this.lockTask = this.locks.request(`unkernel:instance:${disk.name}-${disk.version}`, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error('Sandbox disk is already in use');
      await new Promise(resolve => { this.releaseDisk = resolve; ready(); });
    }).catch(error => { fail(error); });
    await acquired;
  }

  async boot() {
    if (!this.settings.enabled) throw new Error('Linux sandbox is disabled in settings');
    if (this.stopping) throw new Error('Sandbox is shutting down; retry shortly');
    if (this.booting) return this.booting;
    if (this.vm) return this.vm;
    this.state = 'booting';
    this.error = undefined;
    this.touch();
    this.bootAbort = new AbortController();
    this.booting = (async () => {
      let timer;
      try {
        const sdk = this.sdk = await this.loadSdk();
        const support = await sdk.checkSupport();
        if (!support.ok) throw new Error(`Linux sandbox requires Chrome / Edge 137+ with WebAssembly JSPI. ${support.problems?.join('; ') || ''}`);
        await this.acquireDiskLock();
        const reportProgress = progress => { this.progress = progress; this.broadcast({ kind: 'state', state: 'booting', progress }); };
        const image = await loadDistroImage(this.settings.distro, {
          signal: AbortSignal.any([this.bootAbort.signal, AbortSignal.timeout(SANDBOX_IMAGE_TIMEOUT_MS)]),
          onProgress: reportProgress
        });
        // Blob URLs preserve strict Range reads without loading cached bytes over the network.
        this.imageUrl = URL.createObjectURL(image);
        timer = setTimeout(() => this.bootAbort.abort(new Error('Sandbox boot timed out')), SANDBOX_BOOT_TIMEOUT_MS);
        const vm = await sdk.createKernel({
          worker: true, cpus: 1, memoryMiB: this.settings.memoryMiB, jit: true,
          distro: this.imageUrl,
          disks: [{ kind: 'data', template: 'bundled', ...sandboxDisk(this.settings.distro), size: 2 * 1024 ** 3 }],
          ...(this.settings.networkEnabled ? { net: { kind: 'net', backend: sandboxNetBackend(this.settings.wispUrl) } } : {}),
          signal: this.bootAbort.signal,
          onProgress: reportProgress,
          onDiskError: (_index, error) => { this.error = `Disk write failed: ${error.message}`; },
          log: message => { console.debug('[sandbox]', message); }
        });
        this.vm = vm;
        vm.exited.then(() => {
          if (this.vm === vm) {
            this.vm = null;
            this.state = this.stopping ? 'stopped' : 'error';
            this.error = this.stopping ? undefined : 'Linux kernel stopped unexpectedly; reconnect to restart';
            this.cleanupResources();
            this.broadcast({ kind: 'error', error: this.error || 'Sandbox stopped' });
          }
        }).catch(error => { this.error = error.message; });
        // createKernel returns before the guest's vsock command server is necessarily ready.
        await vm.exec('/bin/sh', ['-c', 'true'], { user: 'root', signal: this.bootAbort.signal });
        this.state = 'running';
        this.progress = null;
        this.touch();
        this.broadcast({ kind: 'state', state: 'running' });
        return vm;
      } catch (error) {
        if (this.vm) await this.vm.stop().catch(() => {});
        this.vm = null;
        this.cleanupResources();
        this.state = 'error';
        this.error = error.message;
        throw error;
      } finally { clearTimeout(timer); this.booting = null; }
    })();
    return this.booting;
  }

  cleanupResources() {
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    this.imageUrl = null;
    this.releaseDisk?.();
    this.releaseDisk = null;
    this.pty = null;
    this.ptyPromise = null;
    this.terminalHistory = '';
    this.jobs.clear();
  }

  submit(operation, args, requestId) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)) throw new Error('Invalid requestId');
    const previous = this.tasks.get(requestId);
    if (previous) return { task: this.taskInfo(previous) }; // Retries never run a command twice.
    if (this.stopping) throw new Error('Sandbox is shutting down');
    validateSandboxOperation(operation, args);
    if (!this.settings.enabled) throw new Error('Linux sandbox is disabled in settings');
    if (this.activeTasks().length >= ACTIVE_LIMIT) throw new Error('Sandbox is busy (maximum 4 active commands)');
    const task = { requestId, operation, state: 'queued', startedAt: this.now(), abort: new AbortController() };
    this.tasks.set(requestId, task);
    this.trimTasks();
    this.touch();
    task.promise = this.runTask(task, args);
    return { task: this.taskInfo(task) };
  }

  trimTasks() {
    for (const [id, task] of this.tasks) {
      if (this.tasks.size <= TASK_LIMIT) break;
      if (task.finishedAt) this.tasks.delete(id);
    }
  }

  async runTask(task, args) {
    let timer;
    try {
      if (task.operation === 'job') {
        // Jobs live in this controller; managing them never boots a stopped VM.
        task.state = 'running';
        task.result = await this.runJobOperation(task, args);
        task.state = 'completed';
        return;
      }
      const vm = await this.boot();
      if (task.abort.signal.aborted) throw new Error('Command cancelled');
      task.state = 'running';
      if (task.operation === 'exec') {
        task.result = await this.runExec(vm, task, args);
        task.state = 'completed';
        return;
      }
      timer = setTimeout(() => { task.timedOut = true; task.abort.abort(); }, sandboxTimeoutMs(args.timeoutMs));
      const opts = { user: args.user || 'root', cwd: args.cwd, signal: task.abort.signal, maxBuffer: SANDBOX_MAX_OUTPUT_BYTES };
      if (task.operation === 'skills_scan') {
        const result = await vm.exec('/bin/sh', ['-c', SANDBOX_SKILLS_SCAN_SCRIPT], { ...opts, maxBuffer: 1024 * 1024 });
        task.result = { root: SANDBOX_SKILLS_DIR, stdout: result.stdout };
      } else if (task.operation === 'read_file') {
        const result = await vm.exec('/bin/sh', ['-c', 'test -f "$1" || { echo "Not a regular file" >&2; exit 1; }; test "$(wc -c < "$1")" -le 1048576 || { echo "File exceeds 1 MiB" >&2; exit 1; }; cat -- "$1"', 'read-file', args.path], { ...opts, encoding: 'buffer', maxBuffer: SANDBOX_MAX_FILE_BYTES });
        if (result.exitCode !== 0) throw new Error(new TextDecoder().decode(result.stderr) || 'Unable to read file');
        task.result = { path: args.path, encoding: args.encoding || 'utf8', content: args.encoding === 'base64' ? bytesToBase64(result.stdout) : new TextDecoder().decode(result.stdout), bytes: result.stdout.length };
      } else {
        const input = args.encoding === 'base64' ? base64ToBytes(args.content) : new TextEncoder().encode(args.content);
        const result = await vm.exec('/bin/sh', ['-c', 'cat > "$1"', 'write-file', args.path], { ...opts, input });
        if (result.exitCode !== 0) throw new Error(result.stderr || 'Unable to write file');
        task.result = { path: args.path, bytes: input.length, success: true };
      }
      if (task.abort.signal.aborted) throw new Error('Command cancelled');
      clearTimeout(timer);
      // File operations return only once guest writes have reached the persistent disk.
      if (!await vm.sync({ timeout: 10000 })) throw new Error('Command finished but disk sync failed');
      task.state = 'completed';
    } catch (error) {
      task.state = task.abort.signal.aborted ? 'cancelled' : 'failed';
      task.error = task.timedOut ? 'Command timed out; SIGKILL sent to guest process' : error.message;
      task.code = task.timedOut ? 'SANDBOX_TIMEOUT' : task.abort.signal.aborted ? 'SANDBOX_CANCELLED' : 'SANDBOX_ERROR';
    } finally {
      clearTimeout(timer);
      task.finishedAt = this.now();
      this.touch();
      this.trimTasks();
    }
  }

  // Start the command as a job, wait up to yieldTimeMs, and hand back whatever it printed so far.
  // A command that is still running keeps going; the caller polls it with the job operation.
  async runExec(vm, task, args) {
    if (this.runningJobs().length >= JOB_RUNNING_LIMIT) throw new Error(`Too many running jobs (maximum ${JOB_RUNNING_LIMIT}); stop one with sandbox_job kill`);
    const interactive = args.interactive === true;
    const proc = await vm.spawn('/bin/sh', ['-lc', args.command], { pty: false, user: args.user || 'root', cwd: args.cwd, signal: task.abort.signal });
    const job = new ExecJob({
      id: 'job_' + Math.random().toString(36).slice(2, 8), command: args.command, cwd: args.cwd, user: args.user || 'root',
      proc, interactive, now: this.now, timeoutMs: sandboxTimeoutMs(args.timeoutMs, 600000, 3600000)
    });
    this.jobs.set(job.id, job);
    this.trimJobs();
    job.done.then(() => { this.touch(); if (this.vm === vm && !this.stopping) void vm.sync({ timeout: 10000 }).catch(() => {}); });
    const onAbort = () => { void job.terminate(true); };
    task.abort.signal.addEventListener('abort', onAbort, { once: true });
    try { await job.wait(sandboxWaitMs(args.yieldTimeMs, args.background ? 1500 : 10000)); }
    finally { task.abort.signal.removeEventListener('abort', onAbort); }
    if (task.abort.signal.aborted) throw new Error('Command cancelled');
    if (job.finished) { await job.done; if (!await vm.sync({ timeout: 10000 })) throw new Error('Command finished but disk sync failed'); }
    return job.result();
  }

  async runJobOperation(task, args) {
    if (args.action === 'list') return { jobs: [...this.jobs.values()].map(job => job.info()) };
    const job = this.jobs.get(args.jobId);
    if (!job) throw new Error(`Job ${args.jobId} not found (jobs are lost when the sandbox shuts down and only the latest ${JOB_RETAIN_LIMIT} are kept)`);
    if (args.action === 'write') {
      await job.write(args.input, { eof: args.eof === true });
      await job.wait(sandboxWaitMs(args.waitMs, 1000), { onOutput: true });
    } else if (args.action === 'kill') {
      await job.terminate(args.force === true);
    } else {
      await job.wait(sandboxWaitMs(args.waitMs, 5000), { onOutput: true });
    }
    if (task.abort.signal.aborted) throw new Error('Command cancelled');
    return job.result();
  }

  trimJobs() {
    for (const [id, job] of this.jobs) {
      if (this.jobs.size <= JOB_RETAIN_LIMIT) break;
      if (job.finished) this.jobs.delete(id);
    }
  }

  getTask(id) {
    const task = this.tasks.get(id);
    if (!task) throw new Error('Sandbox task not found (results are retained for the last 20 tasks until shutdown)');
    return { task: this.taskInfo(task) };
  }
  cancel(id) {
    const task = this.tasks.get(id);
    if (!task) throw new Error('Sandbox task not found');
    if (!task.finishedAt) task.abort.abort();
    return { task: this.taskInfo(task) };
  }

  broadcast(message) {
    for (const port of this.ports) {
      try { port.postMessage(message); } catch { this.ports.delete(port); }
    }
  }

  async attach(port, cols, rows) {
    this.ports.add(port);
    this.touch();
    const vm = await this.boot();
    if (!this.ports.has(port)) return;
    if (!this.ptyPromise) {
      this.terminalHistory = '';
      this.ptyPromise = vm.spawn(undefined, undefined, { user: 'root', cols, rows }).then(pty => {
        this.pty = pty;
        return pty;
      }).catch(error => { this.ptyPromise = null; throw error; });
    }
    const pty = await this.ptyPromise;
    if (this.readingPty !== pty) {
      this.readingPty = pty;
      void this.readTerminal(pty);
    }
    if (!this.ports.has(port)) return;
    port.postMessage({ kind: 'state', state: 'running' });
    if (this.terminalHistory) port.postMessage({ kind: 'out', data: this.terminalHistory });
  }

  async readTerminal(pty) {
    const reader = pty.output.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const data = decoder.decode(value, { stream: true });
        this.terminalHistory = (this.terminalHistory + data).slice(-65536);
        this.broadcast({ kind: 'out', data });
        this.touch();
      }
      await pty.ended;
      this.broadcast({ kind: 'error', error: 'Shell exited. Reconnect to open a new shell.' });
    } catch (error) { this.broadcast({ kind: 'error', error: error.message }); }
    finally { reader.releaseLock(); if (this.pty === pty) { this.pty = null; this.ptyPromise = null; } }
  }

  detach(port) { this.ports.delete(port); this.touch(); }
  async terminalInput(data) {
    if (typeof data !== 'string' || data.length > 65536) throw new Error('Terminal input too large');
    this.touch();
    await this.pty?.write(data);
  }
  terminalResize(cols, rows) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || cols > 500 || rows > 300) throw new Error('Invalid terminal dimensions');
    this.pty?.resize(cols, rows);
  }

  async shutdown({ idle = false, destroy = false } = {}) {
    if (idle && (this.activeTasks().length || this.runningJobs().length || this.ports.size || this.previews.size || this.transfers.size || this.booting || this.now() - this.lastActivity < SANDBOX_IDLE_MS)) return { busy: true };
    if (this.stopping) return this.stopping;
    this.stopping = this.performShutdown(destroy).finally(() => { this.stopping = null; });
    return this.stopping;
  }

  async performShutdown(destroy) {
    this.state = 'stopping';
    if (this.booting) this.bootAbort.abort();
    for (const transfer of this.transfers) transfer.abort();
    await Promise.allSettled([...this.transfers].map(transfer => transfer.done));
    for (const lease of this.previews) lease.abort();
    this.previews.clear();
    this.state = 'stopping';
    for (const task of this.activeTasks()) task.abort.abort();
    await Promise.all(this.runningJobs().map(job => job.terminate(true)));
    if (this.booting) { this.bootAbort.abort(); await this.booting.catch(() => {}); }
    await Promise.all(this.activeTasks().map(task => task.promise));
    if (this.pty) await this.pty.close().catch(() => {});
    this.ptyPromise = null;
    if (this.vm) {
      const vm = this.vm;
      if (!destroy && !await vm.sync({ timeout: 10000 })) {
        this.state = 'error';
        throw new Error('Disk sync failed; sandbox was kept open. Retry shutdown.');
      }
      await vm.stop();
      this.vm = null;
    }
    this.cleanupResources();
    await this.lockTask;
    if (destroy) {
      const sdk = this.sdk || await this.loadSdk();
      for (const distro of Object.keys(SANDBOX_DISTROS)) await sdk.resetDataDisk(sandboxDisk(distro));
    }
    this.state = 'stopped';
    this.broadcast({ kind: 'error', error: destroy ? 'Sandbox data deleted' : 'Sandbox shut down' });
    return { state: 'stopped' };
  }

  async checkIdle() {
    if (!this.stopping && !this.booting && !this.activeTasks().length && !this.runningJobs().length && !this.ports.size && !this.previews.size && !this.transfers.size && this.now() - this.lastActivity >= SANDBOX_IDLE_MS) await this.onIdle();
  }
}
