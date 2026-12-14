/* global chrome */
import {
  getPlaygroundLocalStoragePath,
  getPlaygroundProject,
  getPlaygroundProjectPath,
  normalizePlaygroundFileName,
  readPlaygroundLocalStorage,
  replacePlaygroundFile,
  updatePlaygroundLocalStorage
} from "./utils/playgroundProjects";
import { chromeStorageVfs } from "./utils/chromeStorageVfs";
import { normalizePlaygroundStorageChanges } from "./utils/playgroundStorageEntries";
import "./playgroundHost.css";

const params = new URL(window.location.href).searchParams;
const playgroundId = params.get("id") || "";
const expanded = params.get("expanded") || "0";
const bridgeNonce = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const frame = document.getElementById("playground-frame");
const errorPanel = document.getElementById("playground-error");
const pendingWrites = new Map();
const queuedWrites = new Map();
let project = null;
let frameReady = false;
let saveRunning = false;
let reloadQueue = Promise.resolve();
let localStorageInit = { entries: [], persist: false };
let localStorageInitSent = false;
let queuedLocalStorageBatches = [];
let localStorageSaveRunning = false;

function showError(message) {
  errorPanel.textContent = message;
  errorPanel.hidden = false;
}

function postProject() {
  if (!frameReady || !project || !frame.contentWindow) return;
  if (!localStorageInitSent) {
    // Sent once, before the first project load, so the first real preview already sees
    // the saved data. Later loads keep the playground's own in-memory copy.
    localStorageInitSent = true;
    frame.contentWindow.postMessage({
      type: "playground:storage-init",
      bridgeNonce,
      playgroundId,
      entries: localStorageInit.entries,
      persist: localStorageInit.persist
    }, "*");
  }
  frame.contentWindow.postMessage({
    type: "playground:load",
    bridgeNonce,
    playgroundId,
    files: project.files,
    preserveFiles: [...pendingWrites.keys()],
    revision: project.revision
  }, "*");
}

async function initialize() {
  try {
    project = await getPlaygroundProject(playgroundId);
    if (!project) {
      showError(`Playground project not found: ${playgroundId || "(missing id)"}`);
      return;
    }
    try {
      localStorageInit = { entries: await readPlaygroundLocalStorage(playgroundId), persist: true };
    } catch (error) {
      // Run with an in-memory localStorage rather than overwrite data we could not read.
      console.warn("Failed to load playground localStorage:", error);
    }
    const localStoragePath = getPlaygroundLocalStoragePath(playgroundId);
    const sandboxUrl = new URL(chrome.runtime.getURL("playground.html"));
    sandboxUrl.searchParams.set("expanded", expanded);
    sandboxUrl.searchParams.set("embedded", "1");
    sandboxUrl.searchParams.set("bridge", bridgeNonce);
    frame.src = sandboxUrl.toString();
    chromeStorageVfs.watch(getPlaygroundProjectPath(playgroundId), event => {
      // Saving localStorage must not reload the project: the reload re-runs the preview,
      // which may write localStorage again and loop forever.
      if (event.path === localStoragePath) return;
      reloadQueue = reloadQueue.then(async () => {
        project = await getPlaygroundProject(playgroundId);
        postProject();
      }).catch(error => showError(error?.message || String(error)));
    });
  } catch (error) {
    showError(error?.message || String(error));
  }
}

async function drainWrites() {
  if (saveRunning) return;
  saveRunning = true;
  try {
    while (queuedWrites.size > 0) {
      const [file, write] = queuedWrites.entries().next().value;
      queuedWrites.delete(file);
      try {
        await replacePlaygroundFile(playgroundId, file, write.content);
        if (pendingWrites.get(file) === write.operationId) pendingWrites.delete(file);
        project = await getPlaygroundProject(playgroundId);
        postProject();
      } catch (error) {
        if (pendingWrites.get(file) === write.operationId) pendingWrites.delete(file);
        showError(error?.message || String(error));
      }
    }
  } finally {
    saveRunning = false;
    if (queuedWrites.size > 0) void drainWrites();
  }
}

// Batches that arrive while a save is running are merged into the next single write.
async function drainLocalStorage() {
  if (localStorageSaveRunning) return;
  localStorageSaveRunning = true;
  try {
    while (queuedLocalStorageBatches.length > 0) {
      const batches = queuedLocalStorageBatches;
      queuedLocalStorageBatches = [];
      try {
        await updatePlaygroundLocalStorage(playgroundId, batches, { expireAt: project?.expireAt });
      } catch (error) {
        console.warn("Failed to save playground localStorage:", error);
      }
    }
  } finally {
    localStorageSaveRunning = false;
  }
}

window.addEventListener("message", event => {
  if (event.source !== frame.contentWindow || !event.data || typeof event.data !== "object") return;
  if (event.data.bridgeNonce !== bridgeNonce) return;
  if (event.data.type === "playground:ready") {
    frameReady = true;
    postProject();
    return;
  }
  if (event.data.type === "playground:storage-save") {
    if (!localStorageInit.persist || event.data.playgroundId !== playgroundId) return;
    const batch = normalizePlaygroundStorageChanges(event.data);
    if (!batch.clear && batch.changes.length === 0) return;
    queuedLocalStorageBatches.push(batch);
    void drainLocalStorage();
    return;
  }
  if (
    event.data.type !== "playground:write" ||
    event.data.playgroundId !== playgroundId ||
    typeof event.data.content !== "string" ||
    !Number.isSafeInteger(event.data.operationId)
  ) return;

  const file = normalizePlaygroundFileName(event.data.file);
  const content = event.data.content;
  const operationId = event.data.operationId;
  pendingWrites.set(file, operationId);
  queuedWrites.set(file, { content, operationId });
  void drainWrites();
});

void initialize();
