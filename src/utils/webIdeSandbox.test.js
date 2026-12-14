import { beforeEach, describe, expect, it, vi } from "vitest";

const runSandboxOperation = vi.fn();
const sandboxRequest = vi.fn();
vi.mock("../api/sandbox/client", () => ({ runSandboxOperation, sandboxRequest }));

const {
  buildWebIdeShareHtml,
  installToolchain,
  preferredDevPort,
  pruneWebIdeProjects,
  startWebIdeDevServer,
  syncWebIdeFiles,
  ToolchainMissingError,
  webIdeSandboxProjectDir,
  WEBIDE_DEV_JOB_TIMEOUT_MS,
  WEBIDE_TOOLCHAIN_PACKAGE
} = await import("./webIdeSandbox");
const { base64ToBytes } = await import("../api/sandbox/shared");

const READY = "@@TABPILOT_WEBIDE_READY@@";
const ERROR = "@@TABPILOT_WEBIDE_ERROR@@";
const BUILT = "@@TABPILOT_WEBIDE_BUILT@@";

// A fake guest: write_file stores files and exec/job answer through the given handlers.
function createGuest({ exec = () => ({ exitCode: 0, output: "" }), job = () => ({ running: false, exitCode: 0, output: "" }), readFile } = {}) {
  const files = new Map();
  const calls = [];
  runSandboxOperation.mockImplementation(async (action, args) => {
    calls.push({ action, args });
    if (action === "write_file") {
      files.set(args.path, args.encoding === "base64" ? new TextDecoder().decode(base64ToBytes(args.content)) : args.content);
      return { success: true };
    }
    if (action === "exec") return exec(args, files);
    if (action === "job") return job(args);
    if (action === "read_file") return readFile(args);
    throw new Error(`Unexpected sandbox operation: ${action}`);
  });
  return { files, calls };
}

beforeEach(() => {
  runSandboxOperation.mockReset();
  sandboxRequest.mockReset();
});

describe("project paths and ports", () => {
  it("keeps each project in its own directory and rejects unsafe ids", () => {
    expect(webIdeSandboxProjectDir("ide_abc-1")).toBe("/root/webide/ide_abc-1");
    expect(() => webIdeSandboxProjectDir("../etc")).toThrow("Invalid");
    expect(() => webIdeSandboxProjectDir("a b")).toThrow("Invalid");
  });

  it("picks a stable port per project", () => {
    const port = preferredDevPort("ide_1");
    expect(port).toBe(preferredDevPort("ide_1"));
    expect(port).toBeGreaterThanOrEqual(5200);
    expect(port).toBeLessThan(5900);
  });
});

describe("syncWebIdeFiles", () => {
  it("uploads the manifest and runs the guest sync", async () => {
    const guest = createGuest();
    await syncWebIdeFiles({ projectId: "ide_1", entry: "src/main.jsx", files: { "index.html": "<p>héllo</p>" }, removed: ["old.js"], full: true });

    const manifest = JSON.parse(guest.files.get("/tmp/tabpilot-webide-ide_1-sync.json.part000"));
    expect(manifest).toEqual({
      projectDir: "/root/webide/ide_1",
      entry: "src/main.jsx",
      files: { "index.html": "<p>héllo</p>" },
      removed: ["old.js"],
      full: true
    });
    const { command } = guest.calls.find(call => call.action === "exec").args;
    expect(command).toContain("sync '/tmp/tabpilot-webide-ide_1-sync.json'");
    expect(command).toContain("rm -f '/tmp/tabpilot-webide-ide_1-sync.json'");
  });

  it("splits large manifests into several uploads", async () => {
    const guest = createGuest();
    const big = "x".repeat(1024 * 1024);
    await syncWebIdeFiles({ projectId: "ide_1", entry: "", files: { "big.txt": big } });
    const parts = [...guest.files.keys()].filter(path => path.includes(".part")).sort();
    expect(parts.length).toBeGreaterThan(1);
    expect(JSON.parse(parts.map(path => guest.files.get(path)).join("")).files["big.txt"]).toBe(big);
  });

  it("reports a missing toolchain separately", async () => {
    createGuest({ exec: () => ({ exitCode: 42, output: "" }) });
    await expect(syncWebIdeFiles({ projectId: "ide_1", files: {} })).rejects.toBeInstanceOf(ToolchainMissingError);
  });

  it("surfaces the guest error message", async () => {
    createGuest({ exec: () => ({ exitCode: 1, output: `${ERROR}{"message":"Path escapes the project: ../x"}\n` }) });
    await expect(syncWebIdeFiles({ projectId: "ide_1", files: {} })).rejects.toThrow("Path escapes the project");
  });
});

describe("installToolchain", () => {
  it("writes the toolchain package and dev script before installing", async () => {
    const guest = createGuest();
    await installToolchain({ networkEnabled: true });
    expect(JSON.parse(guest.files.get("/opt/tabpilot-webide/toolchain/package.json"))).toEqual(WEBIDE_TOOLCHAIN_PACKAGE);
    expect(guest.files.get("/opt/tabpilot-webide/toolchain/dev-v6.mjs")).toContain("createServer");
    expect(guest.calls.at(-1).args.command).toContain("npm install");
  });

  it("asks to enable networking when the install fails offline", async () => {
    createGuest({ exec: args => (args.command.includes("npm install") ? { exitCode: 1, output: "network unreachable" } : { exitCode: 0, output: "" }) });
    await expect(installToolchain({ networkEnabled: false })).rejects.toThrow(/开启网络[\s\S]*network unreachable/);
  });
});

describe("startWebIdeDevServer", () => {
  it("runs the server as a long background job and waits for the ready marker", async () => {
    const guest = createGuest({
      exec: () => ({ running: true, jobId: "job-1", output: "Installing project dependencies...\n" }),
      job: () => ({ running: true, output: `VITE ready\n${READY}{"port":5300}\n` })
    });
    const outputs = [];
    const server = await startWebIdeDevServer({ projectId: "ide_1", onOutput: output => outputs.push(output) });

    expect(server).toMatchObject({ jobId: "job-1", port: 5300 });
    const exec = guest.calls.find(call => call.action === "exec").args;
    expect(exec).toMatchObject({ background: true, timeoutMs: WEBIDE_DEV_JOB_TIMEOUT_MS, cwd: "/root/webide/ide_1" });
    expect(exec.command).toContain(`serve '/root/webide/ide_1' ${preferredDevPort("ide_1")}`);
    expect(outputs.at(-1)).toContain("VITE ready");
  });

  it("fails with the guest error when the job exits early", async () => {
    createGuest({
      exec: () => ({ running: true, jobId: "job-1", output: "" }),
      job: () => ({ running: false, exitCode: 1, output: `${ERROR}{"message":"npm install failed."}\n` })
    });
    await expect(startWebIdeDevServer({ projectId: "ide_1" })).rejects.toThrow("npm install failed.");
  });
});

describe("buildWebIdeShareHtml", () => {
  it("builds in the guest and joins the downloaded parts", async () => {
    const encode = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const parts = { "/tmp/x.part000": "<html>héllo ", "/tmp/x.part001": "wörld</html>" };
    const guest = createGuest({
      exec: args => (args.command.includes(" build ")
        ? { exitCode: 0, output: `${BUILT}${JSON.stringify({ parts: Object.keys(parts), bytes: 26 })}\n` }
        : { exitCode: 0, output: "" }),
      readFile: args => ({ content: encode(parts[args.path]) })
    });
    const stages = [];
    const result = await buildWebIdeShareHtml({ projectId: "ide_1", onStage: text => stages.push(text) });
    expect(result.html).toBe("<html>héllo wörld</html>");
    expect(result.timings).toMatchObject({ execMs: expect.any(Number), downloadMs: expect.any(Number), bytes: 26 });
    expect(stages).toHaveLength(2);
    const build = guest.calls.find(call => call.action === "exec" && call.args.command.includes(" build ")).args.command;
    expect(build).toContain("build '/root/webide/ide_1' '/tmp/tabpilot-webide-ide_1-share.html'");
    expect(guest.calls.at(-1).args.command).toContain("rm -f");
  });

  it("surfaces build errors and a missing toolchain", async () => {
    createGuest({ exec: () => ({ exitCode: 1, output: `${ERROR}{"message":"Could not resolve ./missing"}
` }) });
    await expect(buildWebIdeShareHtml({ projectId: "ide_1" })).rejects.toThrow("Could not resolve ./missing");
    createGuest({ exec: () => ({ exitCode: 42, output: "" }) });
    await expect(buildWebIdeShareHtml({ projectId: "ide_1" })).rejects.toBeInstanceOf(ToolchainMissingError);
  });
});

describe("pruneWebIdeProjects", () => {
  it("removes only directories that are not kept and reports them", async () => {
    const guest = createGuest({ exec: () => ({ exitCode: 0, output: "removed ide_old\nremoved ide_older\n" }) });
    await expect(pruneWebIdeProjects({ keepIds: ["ide_1", "bad id; rm -rf /", "ide_2"] })).resolves.toEqual(["ide_old", "ide_older"]);
    const { command } = guest.calls[0].args;
    expect(command).toContain('keep=" ide_1 ide_2 "');
    expect(command).toContain("cd /root/webide");
    expect(command).not.toContain("bad id");
  });
});
