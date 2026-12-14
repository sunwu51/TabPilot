import devScriptSource from "./webIdeSandboxDev.mjs?raw";
import { runSandboxOperation, sandboxRequest } from "../api/sandbox/client";
import { base64ToBytes, bytesToBase64 } from "../api/sandbox/shared";

// Bump when the dev script or toolchain packages change, so sandboxes reinstall them.
export const WEBIDE_TOOLCHAIN_VERSION = "6";
const TOOLCHAIN_DIR = "/opt/tabpilot-webide/toolchain";
const DEV_SCRIPT_PATH = `${TOOLCHAIN_DIR}/dev-v${WEBIDE_TOOLCHAIN_VERSION}.mjs`;
const READY_FILE_PATH = `${TOOLCHAIN_DIR}/.ready-v${WEBIDE_TOOLCHAIN_VERSION}`;
// Vite 5.4 still supports Node 18 (Debian's apt version); 5.4.21 has the dev server fixes.
export const WEBIDE_TOOLCHAIN_PACKAGE = Object.freeze({
  name: "tabpilot-webide-toolchain",
  private: true,
  dependencies: { vite: "5.4.21", "@vitejs/plugin-react": "4.3.4", "@vitejs/plugin-vue": "5.2.1" }
});
export const WEBIDE_DEV_JOB_TIMEOUT_MS = 60 * 60 * 1000;
const READY_MARKER = "@@TABPILOT_WEBIDE_READY@@";
const ERROR_MARKER = "@@TABPILOT_WEBIDE_ERROR@@";
const BUILT_MARKER = "@@TABPILOT_WEBIDE_BUILT@@";
const TOOLCHAIN_MISSING_EXIT = 42;
// Raw bytes per upload; base64 keeps each write under the 1 MiB sandbox file limit.
const UPLOAD_PART_BYTES = 600 * 1024;
const OUTPUT_KEEP_CHARS = 64 * 1024;
const SERVER_START_TIMEOUT_MS = 20 * 60 * 1000;

const INSTALL_TOOLCHAIN_SCRIPT = `set -e
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Installing Node.js..."
  if command -v apk >/dev/null 2>&1; then
    apk add --no-cache nodejs npm
  elif command -v apt-get >/dev/null 2>&1; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs npm
  else
    echo "No supported package manager (apk or apt-get) found" >&2
    exit 1
  fi
fi
echo "node $(node -v), npm $(npm -v), arch $(node -p process.arch)"
cd ${TOOLCHAIN_DIR}
echo "Installing Vite..."
npm install --no-audit --no-fund --loglevel=error
touch ${READY_FILE_PATH}`;

export class ToolchainMissingError extends Error {}

export function webIdeSandboxProjectDir(projectId) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(String(projectId || ""))) throw new Error("Invalid WebIDE project id");
  return `/root/webide/${projectId}`;
}

// A stable port per project, so a reopened project tends to keep its preview URL.
export function preferredDevPort(projectId) {
  let hash = 0;
  for (const char of String(projectId)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return 5200 + (hash % 700);
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

export function outputTail(output, lines = 40) {
  return String(output || "").trim().split("\n").slice(-lines).join("\n");
}

function lastMarker(output, marker) {
  const index = String(output || "").lastIndexOf(marker);
  if (index < 0) return null;
  try {
    return JSON.parse(output.slice(index + marker.length).split("\n")[0]);
  } catch {
    return null;
  }
}

async function call(action, args) {
  const result = await runSandboxOperation(action, args);
  if (result?.error) throw new Error(result.error);
  return result;
}

// Run a shell command to completion, following it as a job while it is still running.
async function runCommand(command, { timeoutMs = 15 * 60 * 1000 } = {}) {
  let result = await call("exec", { command, timeoutMs, yieldTimeMs: 20000 });
  let output = result.output || "";
  while (result.running) {
    result = await call("job", { action: "read", jobId: result.jobId, waitMs: 60000 });
    output = (output + (result.output || "")).slice(-OUTPUT_KEEP_CHARS);
  }
  return { exitCode: result.exitCode, status: result.status, output };
}

// Upload text as numbered base64 parts; the caller concatenates them in the guest.
async function uploadParts(prefix, text) {
  const bytes = new TextEncoder().encode(text);
  const paths = [];
  for (let offset = 0, index = 0; offset < bytes.length || index === 0; offset += UPLOAD_PART_BYTES, index += 1) {
    const path = `${prefix}.part${String(index).padStart(3, "0")}`;
    await call("write_file", { path, encoding: "base64", content: bytesToBase64(bytes.subarray(offset, offset + UPLOAD_PART_BYTES)) });
    paths.push(path);
  }
  return paths;
}

export async function getSandboxStatus() {
  return sandboxRequest("status");
}

export async function isToolchainReady() {
  const result = await call("exec", { command: `[ -f ${READY_FILE_PATH} ] && [ -f ${DEV_SCRIPT_PATH} ]`, timeoutMs: 60000 });
  return result.exitCode === 0;
}

export async function installToolchain({ networkEnabled }) {
  await call("exec", { command: `mkdir -p ${TOOLCHAIN_DIR}`, timeoutMs: 60000 });
  await call("write_file", { path: `${TOOLCHAIN_DIR}/package.json`, content: JSON.stringify(WEBIDE_TOOLCHAIN_PACKAGE, null, 2) });
  await call("write_file", { path: DEV_SCRIPT_PATH, content: devScriptSource });
  const result = await runCommand(INSTALL_TOOLCHAIN_SCRIPT, { timeoutMs: 30 * 60 * 1000 });
  if (result.exitCode !== 0) {
    const hint = networkEnabled
      ? "请检查沙盒联网（Wisp / VLESS）是否可用。"
      : "安装 Node.js 和 Vite 需要联网：请在设置中为 Linux 沙盒开启网络后重试。";
    throw new Error(`构建工具安装失败。${hint}\n\n${outputTail(result.output)}`);
  }
}

/** Write VFS files into the sandbox copy of the project. */
export async function syncWebIdeFiles({ projectId, entry, files, removed = [], full = false }) {
  const manifestPath = `/tmp/tabpilot-webide-${projectId}-sync.json`;
  const manifest = JSON.stringify({ projectDir: webIdeSandboxProjectDir(projectId), entry, files, removed, full });
  const parts = await uploadParts(manifestPath, manifest);
  const command = [
    `[ -f ${DEV_SCRIPT_PATH} ] || exit ${TOOLCHAIN_MISSING_EXIT}`,
    `cat ${parts.map(shellQuote).join(" ")} > ${shellQuote(manifestPath)}`,
    `rm -f ${parts.map(shellQuote).join(" ")}`,
    `{ node ${DEV_SCRIPT_PATH} sync ${shellQuote(manifestPath)}; code=$?; rm -f ${shellQuote(manifestPath)}; exit $code; }`
  ].join(" && ");
  const result = await runCommand(command, { timeoutMs: 5 * 60 * 1000 });
  if (result.exitCode === TOOLCHAIN_MISSING_EXIT) throw new ToolchainMissingError("WebIDE toolchain is missing");
  const failure = lastMarker(result.output, ERROR_MARKER);
  if (failure || result.exitCode !== 0) throw new Error(`同步文件到沙盒失败：${failure?.message || outputTail(result.output)}`);
}

/**
 * Start the Vite dev server as a background job and wait until it listens.
 * Returns the job id, the actual port and the output printed so far.
 */
export async function startWebIdeDevServer({ projectId, onOutput }) {
  const dir = webIdeSandboxProjectDir(projectId);
  const command = `exec node ${DEV_SCRIPT_PATH} serve ${shellQuote(dir)} ${preferredDevPort(projectId)}`;
  let result = await call("exec", { command, cwd: dir, background: true, timeoutMs: WEBIDE_DEV_JOB_TIMEOUT_MS, yieldTimeMs: 2000 });
  const jobId = result.jobId;
  let output = result.output || "";
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  for (;;) {
    onOutput?.(output);
    const ready = lastMarker(output, READY_MARKER);
    if (ready) return { jobId, port: ready.port, output };
    if (!result.running) {
      const failure = lastMarker(output, ERROR_MARKER);
      throw new Error(`开发服务器启动失败：${failure?.message || outputTail(output)}`);
    }
    if (Date.now() > deadline) {
      await killSandboxJob(jobId);
      throw new Error(`开发服务器启动超时。\n\n${outputTail(output)}`);
    }
    result = await call("job", { action: "read", jobId, waitMs: 30000 });
    output = (output + (result.output || "")).slice(-OUTPUT_KEEP_CHARS);
  }
}

/**
 * Run vite build in the sandbox copy of the project and return one self-contained
 * HTML document (scripts, styles and assets inlined) for a share link.
 */
export async function buildWebIdeShareHtml({ projectId, onStage = () => {} }) {
  const dir = webIdeSandboxProjectDir(projectId);
  const outFile = `/tmp/tabpilot-webide-${projectId}-share.html`;
  const command = [
    `[ -f ${DEV_SCRIPT_PATH} ] || exit ${TOOLCHAIN_MISSING_EXIT}`,
    `node ${DEV_SCRIPT_PATH} build ${shellQuote(dir)} ${shellQuote(outFile)}`
  ].join(" && ");
  onStage("正在沙盒中执行 vite build（沙盒 CPU 是模拟的，可能要几十秒到几分钟）");
  const started = Date.now();
  const result = await runCommand(command, { timeoutMs: 15 * 60 * 1000 });
  const execMs = Date.now() - started;
  if (result.exitCode === TOOLCHAIN_MISSING_EXIT) throw new ToolchainMissingError("WebIDE toolchain is missing");
  const built = lastMarker(result.output, BUILT_MARKER);
  if (!built || result.exitCode !== 0) {
    const failure = lastMarker(result.output, ERROR_MARKER);
    throw new Error(`构建分享版本失败：${failure?.message || outputTail(result.output)}`);
  }
  onStage("正在读回构建结果");
  const downloadStarted = Date.now();
  const chunks = [];
  for (const part of built.parts) {
    const { content } = await call("read_file", { path: part, encoding: "base64" });
    chunks.push(base64ToBytes(content));
  }
  await call("exec", { command: `rm -f ${built.parts.map(shellQuote).join(" ")}`, timeoutMs: 60000 }).catch(() => {});
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const timings = { ...built.timings, execMs, downloadMs: Date.now() - downloadStarted, bytes: built.bytes };
  return { html: new TextDecoder().decode(bytes), timings };
}

/**
 * Delete sandbox copies of projects that no longer exist in the VFS (for example after
 * their 24 hour expiry). Only directories named like project ids are touched.
 */
export async function pruneWebIdeProjects({ keepIds }) {
  const keep = keepIds.filter(id => /^[a-zA-Z0-9_-]{1,128}$/.test(id));
  const command = [
    `keep=" ${keep.join(" ")} "`,
    "cd /root/webide 2>/dev/null || exit 0",
    "for d in *; do",
    '  [ -d "$d" ] || continue',
    '  case "$keep" in *" $d "*) ;; *) echo "removed $d"; rm -rf -- "$d" ;; esac',
    "done"
  ].join("\n");
  const result = await call("exec", { command, timeoutMs: 5 * 60 * 1000 });
  return String(result.output || "").split("\n").filter(line => line.startsWith("removed ")).map(line => line.slice(8));
}

export async function readSandboxJob(jobId, waitMs = 60000) {
  return call("job", { action: "read", jobId, waitMs });
}

export async function killSandboxJob(jobId) {
  if (!jobId) return;
  try {
    await call("job", { action: "kill", jobId });
  } catch {
    // Already gone, for example after the sandbox shut down.
  }
}

// Fire-and-forget kill for page unload, where awaiting the result is not possible.
export function killSandboxJobOnUnload(jobId) {
  if (!jobId) return;
  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now()}`;
  sandboxRequest("submit", { operation: "job", args: { action: "kill", jobId }, requestId }).catch(() => {});
}

export async function getPreviewUrl(port) {
  const { url } = await sandboxRequest("pages_preview", { port, path: "/" });
  return url;
}
