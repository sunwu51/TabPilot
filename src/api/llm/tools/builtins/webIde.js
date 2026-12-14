/* global chrome */
import { createWebIdeProject, requireWebIdeProject } from "../../../../utils/webIdeProjects";
import { readWebIdeStatus } from "../../../../utils/webIdeStatus";
import { isSandboxEnabled } from "../../../agent/sandboxSkills";

function buildWebIdeUrl(projectId) {
  const url = new URL(chrome.runtime.getURL("webide-host.html"));
  url.searchParams.set("id", projectId);
  return url.toString();
}

// Dev server state and Vite log, published by the WebIDE tab. Does not open anything.
async function readWebIdeProjectStatus(projectId) {
  if (!projectId) return { success: false, error: "projectId is required for action \"status\"." };
  const status = await readWebIdeStatus(projectId);
  if (!status) {
    return { success: true, projectId, open: false, status: "not_open", message: "The project's WebIDE tab is not open. Call webide_project with this projectId to open it and start its dev server." };
  }
  return { success: true, projectId, open: true, ...status, ageMs: Date.now() - status.updatedAt };
}

export async function _execWebIdeProject({ projectId, template = "vanilla", name, expireAt, action = "open" } = {}) {
  if (action === "status") return readWebIdeProjectStatus(projectId);
  // Every WebIDE project runs on a Vite dev server in the Linux sandbox.
  if (!await isSandboxEnabled()) {
    return { success: false, error: "WebIDE needs the Linux sandbox. Ask the user to enable it in the sandbox settings (and turn on its network for the first start, which installs Node.js and Vite)." };
  }
  const project = projectId
    ? await requireWebIdeProject(projectId)
    : await createWebIdeProject({ template, name, expireAt });
  const url = buildWebIdeUrl(project.id);
  const tab = await chrome.tabs.create({ url, active: true });
  if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
  return {
    success: true,
    projectId: project.id,
    template: project.template,
    rootPath: project.rootPath,
    entry: project.entry,
    files: Object.keys(project.files).sort().map(path => `${project.rootPath}/${path}`),
    expireAt: project.expireAt,
    tabId: tab?.id,
    url: tab?.pendingUrl || tab?.url || url
  };
}
