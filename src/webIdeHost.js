/* global chrome */
import { chromeStorageVfs } from "./utils/chromeStorageVfs";
import { getWebIdeFilePath, getWebIdeProjectPath, requireWebIdeProject } from "./utils/webIdeProjects";
import { WebIdeDevSession } from "./utils/webIdeDevSession";
import { clearWebIdeStatus, createStatusPublisher } from "./utils/webIdeStatus";
import { buildWebIdeShareUrl } from "./utils/webIdeShare";
import { createShortLink } from "./utils/shortLink";
import "./webIdeHost.css";

const params = new URL(location.href).searchParams;
const projectId = params.get("id") || "";
const frame = document.getElementById("webide-frame");
const errorPanel = document.getElementById("webide-host-error");
const previewFrame = document.getElementById("webide-preview");
const previewStatus = document.getElementById("webide-preview-status");
const previewPlaceholder = document.getElementById("webide-preview-placeholder");
const previewLog = document.getElementById("webide-preview-log");
const reloadButton = document.getElementById("webide-preview-reload");
const openButton = document.getElementById("webide-preview-open");
const restartButton = document.getElementById("webide-preview-restart");
const logButton = document.getElementById("webide-preview-log-toggle");
const STATUS_LABELS = { idle: "未启动", starting: "启动中", running: "运行中", stopped: "已停止", error: "出错" };
let previousStatus = "idle";
const statusPublisher = createStatusPublisher(projectId);
const nonce = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
let project = null;
let ready = false;
let operationQueue = Promise.resolve();
let devSession = null;
let sandboxState = { status: "idle", message: "", url: "", port: null, log: "" };

function showError(error) {
  errorPanel.textContent = error?.message || String(error);
  errorPanel.hidden = false;
}

function postProject() {
  if (!ready || !project || !frame.contentWindow) return;
  frame.contentWindow.postMessage({ type: "webide:load", nonce, project }, "*");
}

// The preview is embedded here, not in the editor page: this extension page has a normal
// origin, while the editor page is sandboxed and could not register the preview's Service Worker.
function renderPreview(state) {
  const status = state.status || "idle";
  const label = STATUS_LABELS[status] || status;
  previewStatus.textContent = state.message ? `${label}：${state.message}` : label;
  previewStatus.title = previewStatus.textContent;
  previewStatus.dataset.status = status;
  openButton.disabled = status !== "running" || !state.url;
  reloadButton.disabled = status !== "running" || !state.url;
  restartButton.disabled = status === "starting";
  previewLog.textContent = state.log || "";
  if (status === "running" && state.url) {
    // Log updates re-send the state; only (re)load the page when the server (re)started.
    if (previousStatus !== "running" || previewFrame.dataset.url !== state.url) {
      previewFrame.dataset.url = state.url;
      previewFrame.src = state.url;
    }
    previewFrame.hidden = false;
    previewPlaceholder.hidden = true;
  } else {
    previewFrame.hidden = true;
    delete previewFrame.dataset.url;
    previewFrame.removeAttribute("src");
    previewPlaceholder.hidden = false;
    previewPlaceholder.textContent = status === "error" || status === "stopped"
      ? "开发服务器没有运行，点击“日志”查看原因，或“重新同步并重启”。"
      : "正在准备沙盒开发服务器…\n首次使用会安装 Node.js 和 Vite，可能需要几分钟。";
    if ((status === "error" || status === "stopped") && state.log) previewLog.hidden = false;
  }
  previousStatus = status;
}

reloadButton.addEventListener("click", () => {
  if (previewFrame.dataset.url) previewFrame.src = previewFrame.dataset.url;
});
openButton.addEventListener("click", () => {
  if (sandboxState.status === "running" && sandboxState.url) void chrome.tabs.create({ url: sandboxState.url, active: true });
});
restartButton.addEventListener("click", () => void devSession?.restart());
logButton.addEventListener("click", () => {
  previewLog.hidden = !previewLog.hidden;
});

function postSandboxState() {
  renderPreview(sandboxState);
  statusPublisher.publish(sandboxState);
  if (!ready || !frame.contentWindow) return;
  frame.contentWindow.postMessage({ type: "webide:sandbox-state", nonce, state: sandboxState }, "*");
}

// The project runs on a Vite dev server in the Linux sandbox for as long as this page
// is open; the session starts it on the first load and copies later VFS changes over.
function updateDevSession() {
  if (!project) return;
  if (!devSession) {
    devSession = new WebIdeDevSession({
      projectId,
      onState: state => {
        sandboxState = state;
        postSandboxState();
      }
    });
  }
  void devSession.update(project);
}

// Build a single-file snapshot in the sandbox and turn it into a public share link.
async function shareProject(onStage) {
  if (!devSession) throw new Error("WebIDE 项目尚未加载");
  const { html, timings } = await devSession.share({ onStage });
  onStage("正在生成分享链接");
  const linkStarted = Date.now();
  const longUrl = buildWebIdeShareUrl(html);
  const shortUrl = await createShortLink(longUrl);
  return { url: shortUrl || longUrl, shortened: Boolean(shortUrl), timings: { ...timings, linkMs: Date.now() - linkStarted } };
}

async function refreshProject() {
  project = await requireWebIdeProject(projectId);
  postProject();
  updateDevSession();
}

async function initialize() {
  try {
    await refreshProject();
    const url = new URL(chrome.runtime.getURL("webide.html"));
    url.searchParams.set("embedded", "1");
    url.searchParams.set("bridge", nonce);
    frame.src = url.toString();
    chromeStorageVfs.watch(getWebIdeProjectPath(projectId), () => {
      operationQueue = operationQueue.then(refreshProject).catch(showError);
    });
  } catch (error) {
    showError(error);
  }
}

window.addEventListener("message", event => {
  if (event.source !== frame.contentWindow || event.data?.nonce !== nonce) return;
  if (event.data.type === "webide:ready") {
    ready = true;
    postProject();
    postSandboxState();
    return;
  }
  if (event.data.type === "webide:share") {
    const requestId = event.data.requestId;
    // Queue behind pending writes, so the snapshot includes the latest edits.
    operationQueue = operationQueue.then(async () => {
      let reply;
      try {
        const onStage = text => frame.contentWindow?.postMessage({ type: "webide:share-progress", nonce, requestId, text }, "*");
        reply = { ok: true, ...await shareProject(onStage) };
      } catch (error) {
        reply = { ok: false, error: error?.message || String(error) };
      }
      frame.contentWindow?.postMessage({ type: "webide:share-result", nonce, requestId, ...reply }, "*");
    });
    return;
  }
  if (event.data.type !== "webide:write" && event.data.type !== "webide:delete") return;
  const operationId = Number(event.data.operationId);
  const relativePath = String(event.data.path || "");
  operationQueue = operationQueue.then(async () => {
    const path = getWebIdeFilePath(projectId, relativePath);
    if (event.data.type === "webide:delete") {
      await chromeStorageVfs.unlink(path);
    } else {
      await chromeStorageVfs.writeFile(path, String(event.data.content ?? ""), {
        expireAt: project.expireAt
      });
    }
    await refreshProject();
    frame.contentWindow?.postMessage({ type: "webide:saved", nonce, operationId, path: relativePath }, "*");
  }).catch(showError);
});

window.addEventListener("pagehide", () => {
  devSession?.dispose();
  void clearWebIdeStatus(projectId);
});

void initialize();
