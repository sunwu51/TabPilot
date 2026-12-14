import { describe, expect, it, vi } from "vitest";
import { WebIdeDevSession } from "./webIdeDevSession";

class ToolchainMissingError extends Error {}

function project(files, revisions = {}) {
  return {
    id: "ide_1",
    entry: "src/main.jsx",
    files,
    fileStats: Object.fromEntries(Object.keys(files).map(path => [path, { revision: revisions[path] ?? 1 }]))
  };
}

// The job read never resolves on its own unless a test hands out a result.
function createApi({ enabled = true, toolchainReady = true } = {}) {
  let jobCount = 0;
  const jobReads = [];
  const api = {
    ToolchainMissingError,
    getSandboxStatus: vi.fn(async () => ({ settings: { enabled, networkEnabled: true }, state: "running" })),
    isToolchainReady: vi.fn(async () => toolchainReady),
    installToolchain: vi.fn(async () => {}),
    syncWebIdeFiles: vi.fn(async () => {}),
    startWebIdeDevServer: vi.fn(async () => ({ jobId: `job-${++jobCount}`, port: 5300, output: "" })),
    getPreviewUrl: vi.fn(async port => `https://preview.example/?port=${port}`),
    killSandboxJob: vi.fn(async () => {}),
    killSandboxJobOnUnload: vi.fn(),
    buildWebIdeShareHtml: vi.fn(async () => ({ html: "<html>shared</html>", timings: { buildMs: 5 } })),
    pruneWebIdeProjects: vi.fn(async () => []),
    readSandboxJob: vi.fn(() => new Promise(resolve => jobReads.push(resolve)))
  };
  return { api, jobReads };
}

function createStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: vi.fn(async key => (key in data ? { [key]: data[key] } : {})),
    set: vi.fn(async items => Object.assign(data, items)),
    remove: vi.fn(async key => {
      delete data[key];
    })
  };
}

function createSession(options = {}) {
  const { api, jobReads } = createApi(options);
  const storage = createStorage(options.storage);
  const states = [];
  const listProjectIds = options.listProjectIds || (async () => ["ide_1", "ide_2"]);
  const session = new WebIdeDevSession({ projectId: "ide_1", api, storage, listProjectIds, onState: state => states.push(state) });
  return { session, api, jobReads, storage, states };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe("WebIdeDevSession", () => {
  it("starts the dev server on the first project load with a full sync", async () => {
    const { session, api, storage } = createSession();
    await session.update(project({ "index.html": "<div></div>", "src/main.jsx": "x" }));

    expect(api.syncWebIdeFiles).toHaveBeenCalledWith(expect.objectContaining({ projectId: "ide_1", full: true, files: { "index.html": "<div></div>", "src/main.jsx": "x" } }));
    expect(session.state).toMatchObject({ status: "running", url: "https://preview.example/?port=5300", port: 5300 });
    expect(storage.data["webide-dev-job:ide_1"]).toEqual({ jobId: "job-1", port: 5300 });
    expect(api.installToolchain).not.toHaveBeenCalled();
  });

  it("installs the toolchain when the sandbox does not have it yet", async () => {
    const { session, api } = createSession({ toolchainReady: false });
    await session.update(project({ "index.html": "" }));
    expect(api.installToolchain).toHaveBeenCalledWith({ networkEnabled: true });
    expect(session.state.status).toBe("running");
  });

  it("explains that the sandbox must be enabled", async () => {
    const { session, api } = createSession({ enabled: false });
    await session.update(project({ "index.html": "" }));
    expect(session.state).toMatchObject({ status: "error", message: expect.stringContaining("未启用") });
    expect(api.syncWebIdeFiles).not.toHaveBeenCalled();
  });

  it("kills a server left behind by an earlier page before starting", async () => {
    const { session, api, storage } = createSession({ storage: { "webide-dev-job:ide_1": { jobId: "old-job", port: 5300 } } });
    await session.update(project({ "index.html": "" }));
    expect(api.killSandboxJob).toHaveBeenCalledWith("old-job");
    expect(storage.data["webide-dev-job:ide_1"].jobId).toBe("job-1");
  });

  it("syncs only changed and removed files afterwards", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a", "src/main.jsx": "b", "src/old.js": "c" }));
    api.syncWebIdeFiles.mockClear();

    await session.update(project({ "index.html": "a", "src/main.jsx": "b2" }, { "src/main.jsx": 2 }));
    expect(api.syncWebIdeFiles).toHaveBeenCalledWith({ projectId: "ide_1", entry: "src/main.jsx", files: { "src/main.jsx": "b2" }, removed: ["src/old.js"] });

    api.syncWebIdeFiles.mockClear();
    await session.update(project({ "index.html": "a", "src/main.jsx": "b2" }, { "src/main.jsx": 2 }));
    expect(api.syncWebIdeFiles).not.toHaveBeenCalled();
  });

  it("restarts the server when package.json changes", async () => {
    const { session, api } = createSession();
    await session.update(project({ "package.json": "{}" }));
    await session.update(project({ "package.json": "{\"dependencies\":{\"react\":\"18\"}}" }, { "package.json": 2 }));

    expect(api.startWebIdeDevServer).toHaveBeenCalledTimes(2);
    expect(api.killSandboxJob).toHaveBeenCalledWith("job-1");
    expect(session.state.status).toBe("running");
  });

  it("restores everything from the VFS when the toolchain disappeared", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    api.syncWebIdeFiles.mockRejectedValueOnce(new ToolchainMissingError("missing"));
    await session.update(project({ "index.html": "b" }, { "index.html": 2 }));

    expect(api.syncWebIdeFiles).toHaveBeenLastCalledWith(expect.objectContaining({ full: true, files: { "index.html": "b" } }));
    expect(api.startWebIdeDevServer).toHaveBeenCalledTimes(2);
  });

  it("restart() fully syncs again and starts a new server", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    await session.restart();
    expect(api.syncWebIdeFiles).toHaveBeenCalledTimes(2);
    expect(api.syncWebIdeFiles.mock.calls[1][0].full).toBe(true);
    expect(session.state).toMatchObject({ status: "running", url: expect.any(String) });
  });

  it("restarts automatically when the job hits its time limit", async () => {
    const { session, api, jobReads } = createSession();
    await session.update(project({ "index.html": "a" }));
    await flush();
    jobReads[0]({ running: false, status: "timeout", output: "" });
    await vi.waitFor(() => expect(api.startWebIdeDevServer).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(session.state.status).toBe("running"));
  });

  it("reports a server that exited and waits for a manual restart", async () => {
    const { session, api, jobReads } = createSession();
    await session.update(project({ "index.html": "a" }));
    await flush();
    jobReads[0]({ running: false, status: "exited", exitCode: 1, output: "boom\n" });
    await vi.waitFor(() => expect(session.state.status).toBe("stopped"));
    expect(session.state.message).toContain("退出码 1");
    expect(session.state.log).toContain("boom");

    // Later edits do not start it silently; the user decides.
    await session.update(project({ "index.html": "b" }, { "index.html": 2 }));
    expect(api.startWebIdeDevServer).toHaveBeenCalledTimes(1);
  });

  it("builds a share snapshot after syncing pending edits", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    session.project = project({ "index.html": "b" }, { "index.html": 2 });
    api.syncWebIdeFiles.mockClear();

    await expect(session.share()).resolves.toMatchObject({ html: "<html>shared</html>", timings: { syncMs: expect.any(Number), buildMs: 5 } });
    expect(api.syncWebIdeFiles).toHaveBeenCalledWith(expect.objectContaining({ files: { "index.html": "b" } }));
    expect(api.buildWebIdeShareHtml).toHaveBeenCalledWith({ projectId: "ide_1", onStage: expect.any(Function) });
  });

  it("refuses to share before the server has started", async () => {
    const { session } = createSession({ enabled: false });
    await session.update(project({ "index.html": "a" }));
    await expect(session.share()).rejects.toThrow("还没有启动");
  });

  it("reinstalls the toolchain and retries when sharing finds it missing", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    api.buildWebIdeShareHtml.mockRejectedValueOnce(new ToolchainMissingError("missing"));
    await expect(session.share()).resolves.toMatchObject({ html: "<html>shared</html>" });
    expect(api.startWebIdeDevServer).toHaveBeenCalledTimes(2);
  });

  it("prunes sandbox copies of projects missing from the VFS, once per page", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    await flush();
    expect(api.pruneWebIdeProjects).toHaveBeenCalledWith({ keepIds: ["ide_1", "ide_2"] });
    await session.restart();
    await flush();
    expect(api.pruneWebIdeProjects).toHaveBeenCalledTimes(1);
  });

  it("does not prune when the VFS listing is unreliable or lacks this project", async () => {
    for (const ids of [null, ["ide_other"]]) {
      const { session, api } = createSession({ listProjectIds: async () => ids });
      await session.update(project({ "index.html": "a" }));
      await flush();
      expect(api.pruneWebIdeProjects).not.toHaveBeenCalled();
    }
  });

  it("stop() kills the server and forgets it", async () => {
    const { session, api, storage } = createSession();
    await session.update(project({ "index.html": "a" }));
    await session.stop();
    expect(api.killSandboxJob).toHaveBeenCalledWith("job-1");
    expect(storage.data["webide-dev-job:ide_1"]).toBeUndefined();
    expect(session.state.status).toBe("idle");
  });

  it("dispose() kills the server without waiting", async () => {
    const { session, api } = createSession();
    await session.update(project({ "index.html": "a" }));
    session.dispose();
    expect(api.killSandboxJobOnUnload).toHaveBeenCalledWith("job-1");
  });
});
