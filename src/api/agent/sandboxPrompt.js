import { SANDBOX_MAX_UPLOAD_BYTES } from "../sandbox/shared";

// Only injected while the Linux sandbox is enabled, so the model never plans around a tool it cannot use.
export function buildSandboxSystemPrompt({ sandboxEnabled = false } = {}) {
  if (!sandboxEnabled) return "";
  const uploadLimitMiB = Math.round(SANDBOX_MAX_UPLOAD_BYTES / 1024 / 1024);
  return (
    `\n\nLinux sandbox:\n` +
    `- An isolated, persistent Linux environment (Alpine or Debian, runs as root) inside the user's browser. Enable its tools with tool_list_group("sandbox"): sandbox_exec, sandbox_job, sandbox_read_file, sandbox_write_file.\n` +
    `- Use it to run code and scripts, use Linux command-line tools, install packages, run skills, run long jobs or servers, and process files.\n` +
    `- Do not use it for tasks that need no code or files (answering, writing text), or for browser tabs and pages (use the tab tools).\n` +
    `- It cannot see the user's computer. Its filesystem is separate from the host filesystem and the browser VFS, so never try to read host paths such as C:\\... or ~/Downloads.\n` +
    `- Files get in only by (a) the user uploading them in the sandbox Files panel (max ${uploadLimitMiB} MiB each, placed in the directory the user is browsing; ask for the path if you do not know it), or (b) you writing them with sandbox_write_file / sandbox_exec.\n` +
    `- Files get out only by the user downloading them from the Files panel. When you produce a result file, give its absolute path and tell the user to download it there. Package folders first (for example zip -r). sandbox_read_file / sandbox_write_file are limited to 1 MiB.\n` +
    `- Network is off unless the user enabled it in the sandbox settings. If a download or install fails for lack of network, tell the user to enable it.\n` +
    `- Long commands become background jobs; follow them with sandbox_job.\n` +
    `- WebIDE projects (webide_project) already run in this sandbox under /root/webide/<id>, managed by the WebIDE tab. Never install, build, serve, or edit those files with the sandbox tools; edit the project's VFS files and package.json instead, and the tab syncs, installs, and hot-reloads automatically.\n` +
    `- It boots in seconds and wakes automatically when you call a sandbox tool, so starting it is cheap: use it whenever it helps, and do not avoid it or ask the user to start it. It shuts down after 10 idle minutes with no running job, which ends running jobs and processes (restart servers if you still need them).\n` +
    `- The disk is persistent: installed software and saved files survive shutdowns, so do not reinstall tools or redo work you already did. Check first (for example command -v node, ls the directory). Only a factory reset in the sandbox settings wipes it.\n` +
    `- Guest localhost is not the user's localhost. To show a web service to the user, run it as a background job and give them the previewUrl from listeningPorts.\n`
  );
}
