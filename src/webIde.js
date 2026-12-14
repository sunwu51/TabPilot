import { normalizeWebIdePath } from "./utils/webIdePaths";
import { javascript } from "@codemirror/lang-javascript";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { json } from "@codemirror/lang-json";
import { EditorState, Compartment } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import "./webIde.css";

const params = new URL(location.href).searchParams;
const embedded = params.get("embedded") === "1" && window.parent !== window;
const nonce = embedded ? params.get("bridge") || "" : "";
const root = document.getElementById("webide-root");
let project = null;
let activePath = "";
let openPaths = [];
let files = {};
let dirtyPaths = new Set();
const pendingOperations = new Map();
let operationId = 1;
let saveTimer = null;
let shareRequestId = 1;
const pendingShares = new Map();
const shareProgress = new Map();

// "syncMs 1200, buildMs 30000" -> "同步 1.2s、构建 30s"; shown after a share so slow steps are visible.
function describeShareTimings(timings = {}) {
  const labels = [["syncMs", "同步"], ["prepareMs", "准备"], ["loadViteMs", "加载 Vite"], ["buildMs", "构建"], ["inlineMs", "内联"], ["execMs", "沙盒总耗时"], ["downloadMs", "读回"], ["linkMs", "生成链接"]];
  return labels.filter(([key]) => Number.isFinite(timings[key])).map(([key, label]) => `${label} ${(timings[key] / 1000).toFixed(1)}s`).join("，");
}

const shell = element("div", "webide-shell");
const toolbar = element("header", "webide-toolbar");
const title = element("div", "webide-title", "WebIDE");
const templateLabel = element("span", "webide-template", "");
const shareButton = element("button", "webide-command", "分享");
shareButton.type = "button";
shareButton.disabled = true;
shareButton.title = "在沙盒中构建当前项目，并生成公开分享链接（快照，单个 HTML 文件）";
// Share feedback sits right under the toolbar, next to the button that was clicked.
const shareBanner = element("div", "webide-share-banner");
shareBanner.hidden = true;
const shareMessage = element("div", "webide-share-message", "");
const shareDetail = element("div", "webide-share-detail", "");
const shareLink = document.createElement("input");
shareLink.className = "webide-share-link";
shareLink.readOnly = true;
shareLink.hidden = true;
shareLink.setAttribute("aria-label", "项目分享链接，可手动复制");
const copyButton = element("button", "webide-command", "复制");
copyButton.type = "button";
copyButton.title = "复制链接";
copyButton.setAttribute("aria-label", "复制链接");
copyButton.hidden = true;
const closeBanner = element("button", "webide-icon-button", "×");
closeBanner.type = "button";
closeBanner.title = "关闭";
closeBanner.setAttribute("aria-label", "关闭");
const shareText = element("div", "webide-share-text");
shareText.append(shareMessage, shareDetail);
shareBanner.append(shareText, shareLink, copyButton, closeBanner);

function showShareBanner(kind, message, detail = "") {
  shareBanner.hidden = false;
  shareBanner.dataset.kind = kind;
  shareMessage.textContent = message;
  shareDetail.textContent = detail;
}
const workspace = element("div", "webide-workspace");
const sidebar = element("aside", "webide-sidebar");
const sidebarHeader = element("div", "webide-sidebar-header");
const filesLabel = element("span", "", "Files");
const addFileButton = element("button", "webide-icon-button", "+");
addFileButton.type = "button";
addFileButton.title = "Create file";
addFileButton.setAttribute("aria-label", "Create file");
const fileList = element("div", "webide-file-list");
const editorPane = element("section", "webide-editor-pane");
const tabs = element("div", "webide-tabs");
const editor = element("div", "webide-editor");
editor.setAttribute("aria-label", "Project file editor");
const languageCompartment = new Compartment();
const editableCompartment = new Compartment();
let editorView = null;
let suppressEditorChanges = false;
let compositionActive = false;
const errors = element("div", "webide-errors");
errors.hidden = true;
const statusbar = element("footer", "webide-statusbar");
const statusText = element("span", "", "Waiting for project");
const fileStatus = element("span", "", "");

toolbar.append(title, templateLabel, shareButton);
sidebarHeader.append(filesLabel, addFileButton);
sidebar.append(sidebarHeader, fileList);
editorPane.append(tabs, editor, errors);
workspace.append(sidebar, editorPane);
statusbar.append(statusText, fileStatus);
shell.append(toolbar, shareBanner, workspace, statusbar);
root.append(shell);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function normalizePath(path) {
  return normalizeWebIdePath(path);
}

function languageForPath(path) {
  const extension = path.split(".").pop()?.toLowerCase();
  if (extension === "jsx") return javascript({ jsx: true });
  if (extension === "tsx") return javascript({ jsx: true, typescript: true });
  if (extension === "js" || extension === "mjs" || extension === "cjs") return javascript({ jsx: true });
  if (extension === "ts") return javascript({ typescript: true });
  if (extension === "css") return css();
  if (extension === "json") return json();
  if (extension === "html" || extension === "htm") return html();
  return [];
}

function createEditor() {
  editorView = new EditorView({
    state: EditorState.create({
      doc: "",
      extensions: [
        oneDark,
        lineNumbers(),
        highlightSpecialChars(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorState.tabSize.of(2),
        languageCompartment.of([]),
        editableCompartment.of(EditorView.editable.of(false)),
        EditorView.updateListener.of(update => {
          if (!update.docChanged || suppressEditorChanges || !activePath) return;
          files[activePath] = update.state.doc.toString();
          dirtyPaths.add(activePath);
          if (compositionActive || update.view.composing) return;
          scheduleSave();
        })
      ]
    }),
    parent: editor
  });
  editor.addEventListener("compositionstart", () => {
    compositionActive = true;
  });
  editor.addEventListener("compositionend", () => {
    compositionActive = false;
    if (!activePath) return;
    scheduleSave();
  });
}

const SANDBOX_STATUS_LABELS = { idle: "未启动", starting: "启动中", running: "运行中", stopped: "已停止", error: "出错" };

// The preview itself lives in the host page; the editor only mirrors the status.
function renderSandboxState(state = {}) {
  const status = state.status || "idle";
  statusText.textContent = `沙盒：${SANDBOX_STATUS_LABELS[status] || status}`;
}

function copyShareLink() {
  shareLink.focus();
  shareLink.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

// Ask the host page to build a single-file snapshot in the sandbox and publish it.
async function shareProject() {
  if (!project || shareButton.disabled) return;
  shareButton.disabled = true;
  shareButton.textContent = "生成中…";
  shareLink.hidden = true;
  copyButton.hidden = true;
  errors.hidden = true;
  const requestId = shareRequestId++;
  const startedAt = Date.now();
  let stage = "正在准备分享";
  const showProgress = () => {
    showShareBanner("progress", `${stage}…（已用 ${Math.round((Date.now() - startedAt) / 1000)}s）`, "可以继续编辑，生成完成后这里会显示链接。");
  };
  showProgress();
  shareProgress.set(requestId, text => {
    stage = text;
    showProgress();
  });
  const progressTimer = setInterval(showProgress, 1000);
  try {
    const reply = await new Promise(resolve => {
      pendingShares.set(requestId, resolve);
      window.parent.postMessage({ type: "webide:share", nonce, requestId }, "*");
    });
    if (!reply.ok) throw new Error(reply.error || "分享失败");
    shareLink.value = reply.url;
    shareLink.hidden = false;
    copyButton.hidden = false;
    // Clipboard access can be denied in this sandboxed page; the button copies on a real click.
    let copied = false;
    try {
      await navigator.clipboard.writeText(reply.url);
      copied = true;
    } catch {
      copied = false;
    }
    if (!copied) {
      shareLink.focus();
      shareLink.select();
    }
    const detail = describeShareTimings(reply.timings);
    showShareBanner("done",
      copied
        ? (reply.shortened ? "✓ 链接已复制" : "✓ 链接已复制（短链接服务不可用）")
        : "✓ 链接已生成",
      detail ? `耗时：${detail}` : "");
  } catch (error) {
    showShareBanner("error", `分享失败：${error?.message || String(error)}`);
  } finally {
    clearInterval(progressTimer);
    shareProgress.delete(requestId);
    shareButton.disabled = false;
    shareButton.textContent = "分享";
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!activePath || !dirtyPaths.has(activePath)) return;
    const currentOperationId = operationId++;
    pendingOperations.set(activePath, currentOperationId);
    window.parent.postMessage({
      type: "webide:write",
      nonce,
      operationId: currentOperationId,
      path: activePath,
      content: files[activePath]
    }, "*");
  }, 250);
}

function setActiveFile(path) {
  if (!Object.prototype.hasOwnProperty.call(files, path)) return;
  if (!editorView) createEditor();
  const shouldUpdateEditor = activePath !== path || editorView.state.doc.toString() !== files[path];
  activePath = path;
  if (!openPaths.includes(path)) openPaths.push(path);
  if (shouldUpdateEditor) {
    suppressEditorChanges = true;
    editorView.dispatch({
      changes: { from: 0, to: editorView.state.doc.length, insert: files[path] },
      effects: [
        languageCompartment.reconfigure(languageForPath(path)),
        editableCompartment.reconfigure(EditorView.editable.of(true))
      ]
    });
    suppressEditorChanges = false;
  }
  fileStatus.textContent = path;
  renderFiles();
  renderTabs();
}

function renderFiles() {
  fileList.replaceChildren(...Object.keys(files).sort().map(path => {
    const button = element("button", `webide-file${path === activePath ? " is-active" : ""}`, path);
    button.type = "button";
    button.title = path;
    button.addEventListener("click", () => setActiveFile(path));
    return button;
  }));
}

function renderTabs() {
  tabs.replaceChildren(...openPaths.filter(path => Object.prototype.hasOwnProperty.call(files, path)).map(path => {
    const button = element("button", `webide-tab${path === activePath ? " is-active" : ""}`, path.split("/").pop());
    button.type = "button";
    button.title = path;
    button.addEventListener("click", () => setActiveFile(path));
    return button;
  }));
}

function loadProject(nextProject) {
  project = nextProject;
  if (shareButton.textContent === "分享") shareButton.disabled = false;
  const incomingFiles = nextProject.files || {};
  for (const [path, content] of Object.entries(incomingFiles)) {
    if (!dirtyPaths.has(path)) files[path] = String(content);
  }
  for (const path of Object.keys(files)) {
    if (!Object.prototype.hasOwnProperty.call(incomingFiles, path) && !dirtyPaths.has(path)) delete files[path];
  }
  title.textContent = nextProject.name || nextProject.id;
  templateLabel.textContent = nextProject.template;
  const preferredPath = activePath && files[activePath] != null ? activePath : nextProject.entry;
  setActiveFile(files[preferredPath] != null ? preferredPath : Object.keys(files).sort()[0]);
}

shareButton.addEventListener("click", () => void shareProject());
copyButton.addEventListener("click", () => {
  copyButton.textContent = copyShareLink() ? "✓" : "复制";
  setTimeout(() => { copyButton.textContent = "复制"; }, 1500);
});
closeBanner.addEventListener("click", () => { shareBanner.hidden = true; });
addFileButton.addEventListener("click", () => {
  const path = normalizePath(prompt("New project-relative file path", "src/component.js") || "");
  if (!path || path === ".project.json" || files[path] != null) return;
  files[path] = "";
  dirtyPaths.add(path);
  setActiveFile(path);
  scheduleSave();
});

window.addEventListener("message", event => {
  if (!embedded || event.source !== window.parent || event.data?.nonce !== nonce) return;
  if (event.data.type === "webide:load") loadProject(event.data.project);
  if (event.data.type === "webide:sandbox-state") renderSandboxState(event.data.state);
  if (event.data.type === "webide:share-progress") shareProgress.get(event.data.requestId)?.(String(event.data.text || ""));
  if (event.data.type === "webide:share-result") {
    pendingShares.get(event.data.requestId)?.(event.data);
    pendingShares.delete(event.data.requestId);
  }
  if (event.data.type === "webide:saved") {
    const path = String(event.data.path || "");
    if (pendingOperations.get(path) === Number(event.data.operationId)) {
      pendingOperations.delete(path);
      dirtyPaths.delete(path);
      statusText.textContent = `Saved ${new Date().toLocaleTimeString()}`;
    }
  }
});

if (embedded) window.parent.postMessage({ type: "webide:ready", nonce }, "*");
else statusText.textContent = "Open through webide-host.html with a project id";
