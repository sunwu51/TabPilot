import * as sandboxApi from "./webIdeSandbox";
import { listWebIdeProjectIds } from "./webIdeProjects";

const LOG_KEEP_CHARS = 32 * 1024;
// Restart automatically only when the job hit its time limit and was otherwise healthy.
const MAX_AUTO_RESTARTS = 3;

function fileRevisions(project) {
  const revisions = new Map();
  for (const path of Object.keys(project.files || {})) {
    revisions.set(path, project.fileStats?.[path]?.revision ?? project.files[path]);
  }
  return revisions;
}

/**
 * Runs one WebIDE project's Vite dev server in the Linux sandbox. The VFS stays the
 * source of truth: every (re)start fully syncs it into the sandbox, and later VFS
 * changes are copied over file by file so Vite can hot-reload them.
 *
 * Status: idle → starting → running, or error / stopped. The owner page shows it.
 */
export class WebIdeDevSession {
  constructor({ projectId, onState = () => {}, api = sandboxApi, storage = globalThis.chrome?.storage?.session, listProjectIds = listWebIdeProjectIds }) {
    this.projectId = projectId;
    this.onState = onState;
    this.api = api;
    this.storage = storage;
    this.listProjectIds = listProjectIds;
    this.pruned = false;
    this.state = { status: "idle", message: "", url: "", port: null, log: "" };
    this.project = null;
    this.synced = null;
    this.jobId = null;
    this.generation = 0;
    this.autoRestarts = 0;
    this.closed = false;
    this.queue = Promise.resolve();
  }

  get storageKey() {
    return `webide-dev-job:${this.projectId}`;
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  appendLog(text) {
    if (!text) return;
    this.setState({ log: (this.state.log + text).slice(-LOG_KEEP_CHARS) });
  }

  enqueue(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Start for the first time, or apply a newer project snapshot. */
  update(project) {
    this.project = project;
    return this.enqueue(async () => {
      if (this.closed) return;
      if (!this.synced || !["running", "starting"].includes(this.state.status)) {
        if (this.state.status === "idle") await this.startNow();
        return;
      }
      await this.syncChanges();
    });
  }

  /** Full sync from the VFS and a fresh dev server, e.g. after files were lost. */
  restart() {
    return this.enqueue(async () => {
      if (this.closed || !this.project) return;
      this.autoRestarts = 0;
      await this.startNow();
    });
  }

  /**
   * Build a self-contained HTML snapshot for a share link. Runs after the queued
   * syncs, so it includes every edit the VFS already has.
   */
  share({ onStage = () => {} } = {}) {
    return this.enqueue(async () => {
      if (this.closed) throw new Error("WebIDE 已关闭");
      if (!this.synced) throw new Error("沙盒开发服务器还没有启动成功，请先启动后再分享。");
      // A stopped server no longer receives edits; bring the sandbox copy up to date first.
      onStage("正在把最新改动同步到沙盒");
      const syncStarted = Date.now();
      await this.syncChanges();
      const syncMs = Date.now() - syncStarted;
      const build = async () => {
        const result = await this.api.buildWebIdeShareHtml({ projectId: this.projectId, onStage });
        return { ...result, timings: { syncMs, ...result.timings } };
      };
      try {
        return await build();
      } catch (error) {
        if (!(error instanceof this.api.ToolchainMissingError)) throw error;
        // The sandbox lost the toolchain (e.g. factory reset): reinstall, then retry once.
        await this.startNow();
        if (!this.synced || this.state.status !== "running") throw new Error(this.state.message || "沙盒开发服务器启动失败");
        return build();
      }
    });
  }

  async startNow() {
    const generation = ++this.generation;
    const project = this.project;
    const { api } = this;
    this.setState({ status: "starting", message: "正在检查 Linux 沙盒…", url: "", port: null, log: "" });
    try {
      const status = await api.getSandboxStatus();
      if (!status.settings?.enabled) throw new Error("Linux 沙盒未启用。请在设置中启用 Linux 沙盒后再使用沙盒模式。");
      if (status.state !== "running") this.setState({ message: "正在启动 Linux 沙盒（首次启动可能需要 1–2 分钟）…" });

      await this.stopJob();
      if (!await api.isToolchainReady()) {
        this.setState({ message: "正在安装 Node.js 和 Vite（只在第一次需要，可能需要几分钟）…" });
        await api.installToolchain({ networkEnabled: status.settings?.networkEnabled === true });
      }

      this.setState({ message: "正在把项目文件同步到沙盒…" });
      const synced = fileRevisions(project);
      await api.syncWebIdeFiles({ projectId: this.projectId, entry: project.entry, files: project.files, full: true });
      this.synced = synced;

      this.setState({ message: "正在启动 Vite 开发服务器（依赖变化时会先执行 npm install）…" });
      const server = await api.startWebIdeDevServer({
        projectId: this.projectId,
        onOutput: output => this.setState({ log: output.slice(-LOG_KEEP_CHARS) })
      });
      if (generation !== this.generation || this.closed) {
        await api.killSandboxJob(server.jobId);
        return;
      }
      this.jobId = server.jobId;
      await this.storage?.set({ [this.storageKey]: { jobId: server.jobId, port: server.port } }).catch?.(() => {});
      const url = await api.getPreviewUrl(server.port);
      this.setState({ status: "running", message: `Vite 开发服务器运行在沙盒端口 ${server.port}`, url, port: server.port });
      void this.monitor(server.jobId, generation);
      void this.pruneOrphans();
    } catch (error) {
      if (generation !== this.generation) return;
      this.setState({ status: "error", message: error?.message || String(error) });
    }
  }

  // Once per page: remove sandbox copies of projects that are gone from the VFS (expired).
  // Skipped unless the VFS listing is reliable and contains this project.
  async pruneOrphans() {
    if (this.pruned) return;
    this.pruned = true;
    try {
      const ids = await this.listProjectIds();
      if (!Array.isArray(ids) || !ids.includes(this.projectId)) return;
      await this.api.pruneWebIdeProjects({ keepIds: ids });
    } catch {
      // Cleanup is best effort; it retries the next time the project is opened.
    }
  }

  // Copy changed VFS files into the sandbox; Vite's watcher hot-reloads them.
  async syncChanges() {
    const next = fileRevisions(this.project);
    const changed = {};
    for (const [path, revision] of next) {
      if (this.synced.get(path) !== revision) changed[path] = this.project.files[path];
    }
    const removed = [...this.synced.keys()].filter(path => !next.has(path));
    if (!Object.keys(changed).length && !removed.length) return;
    // New dependencies need npm install, which only happens when the server starts.
    if (Object.prototype.hasOwnProperty.call(changed, "package.json")) {
      await this.startNow();
      return;
    }
    try {
      await this.api.syncWebIdeFiles({ projectId: this.projectId, entry: this.project.entry, files: changed, removed });
      this.synced = next;
    } catch (error) {
      if (error instanceof this.api.ToolchainMissingError) {
        await this.startNow();
        return;
      }
      this.appendLog(`\n[sync failed] ${error?.message || error}\n`);
    }
  }

  async monitor(jobId, generation) {
    while (!this.closed && this.jobId === jobId && generation === this.generation) {
      let result;
      try {
        result = await this.api.readSandboxJob(jobId, 60000);
      } catch (error) {
        if (this.jobId !== jobId || this.closed) return;
        this.jobId = null;
        this.setState({ status: "stopped", message: `开发服务器已停止：${error?.message || error}`, url: "" });
        return;
      }
      if (this.jobId !== jobId || this.closed) return;
      this.appendLog(result.output);
      if (result.running) continue;
      this.jobId = null;
      if (result.status === "timeout" && this.autoRestarts < MAX_AUTO_RESTARTS) {
        // Jobs have a one-hour limit; keep the server up while the project is open.
        this.autoRestarts += 1;
        void this.enqueue(() => this.startNow());
        return;
      }
      const reason = result.exitCode != null ? `退出码 ${result.exitCode}` : result.status;
      this.setState({ status: "stopped", message: `开发服务器已停止（${reason}）。点击“重新同步并重启”恢复。`, url: "" });
      return;
    }
  }

  async stopJob() {
    let jobId = this.jobId;
    this.jobId = null;
    if (!jobId && this.storage) {
      // A server left behind by an earlier page for this project (e.g. after a reload).
      const stored = await this.storage.get(this.storageKey).catch?.(() => ({}));
      jobId = stored?.[this.storageKey]?.jobId || null;
    }
    if (jobId) await this.api.killSandboxJob(jobId);
    await this.storage?.remove(this.storageKey).catch?.(() => {});
  }

  /** Stop the dev server and forget it. */
  stop() {
    this.generation += 1;
    return this.enqueue(async () => {
      await this.stopJob();
      this.synced = null;
      this.setState({ status: "idle", message: "", url: "", port: null });
    });
  }

  /** Page unload: no awaiting, just ask the sandbox to kill the server. */
  dispose() {
    this.closed = true;
    this.generation += 1;
    if (this.jobId) this.api.killSandboxJobOnUnload(this.jobId);
    this.jobId = null;
  }
}
