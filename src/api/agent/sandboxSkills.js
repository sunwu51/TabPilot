// Skills are plain directories in the Linux sandbox: ~/.agents/skills/<name>/SKILL.md.
// Only the front matter (name + description) goes into the system prompt; the agent reads the
// whole file with skill_load when a task matches. The index is cached in extension storage so
// building a prompt never has to boot the VM.
/* global chrome */
import { runSandboxOperation, sandboxRequest } from "../sandbox/client";
import { SANDBOX_SKILLS_DIR } from "../sandbox/shared";
import { loadAgentSkills, mergeScannedSkills, saveAgentSkills } from "./skills";

const MARKER = "\u0001SKILL\u0001";

function unquote(value) {
  const text = String(value).trim();
  if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) {
    return text[0] === '"' ? text.slice(1, -1).replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n") : text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

// A small YAML subset: `key: value`, quoted values, block scalars (| >) and indented continuations.
export function parseSkillMarkdown(markdown) {
  const text = String(markdown || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const match = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const header = {};
  const body = match ? text.slice(match[0].length) : text;
  if (match) {
    const lines = match[1].split("\n");
    for (let index = 0; index < lines.length; index++) {
      const found = lines[index].match(/^([A-Za-z0-9_.-]+):[ \t]*(.*)$/);
      if (!found) continue;
      const [, key, rawValue] = found;
      const block = /^[>|][+-]?$/.test(rawValue.trim()) ? rawValue.trim()[0] : "";
      const parts = [];
      while (index + 1 < lines.length && (/^[ \t]+\S/.test(lines[index + 1]) || (block && lines[index + 1] === ""))) parts.push(lines[++index].trim());
      let value;
      if (block) value = parts.join(block === ">" ? " " : "\n").trim();
      else value = [unquote(rawValue), ...parts].filter(Boolean).join(" ");
      if (value) header[key] = value.slice(0, 2000);
    }
  }
  return { header, body };
}

export function parseSkillScan(stdout, root = SANDBOX_SKILLS_DIR) {
  const skills = [];
  for (const chunk of String(stdout || "").split(MARKER).slice(1)) {
    const newline = chunk.indexOf("\n");
    const file = chunk.slice(0, newline).trim();
    if (!file.startsWith(root + "/")) continue;
    const relative = file.slice(root.length + 1);
    const slash = relative.lastIndexOf("/");
    const path = slash >= 0 ? relative.slice(0, slash) : "";
    const { header, body } = parseSkillMarkdown(chunk.slice(newline + 1));
    const fallbackName = path ? path.split("/").at(-1) : "skill";
    const firstLine = body.split("\n").map(line => line.trim()).find(line => line && !line.startsWith("#"));
    const { name, description, ...rest } = header;
    skills.push({
      path: path || fallbackName,
      file,
      directory: path ? `${root}/${path}` : root,
      name: name || fallbackName,
      description: description || (firstLine || "").slice(0, 300),
      header: rest
    });
  }
  return skills;
}

export async function scanSandboxSkills() {
  const result = await runSandboxOperation("skills_scan", {});
  if (result.error) throw new Error(result.error);
  return parseSkillScan(result.stdout, result.root || SANDBOX_SKILLS_DIR);
}

export async function isSandboxEnabled() {
  try {
    const { sandboxSettings } = await chrome.storage.local.get({ sandboxSettings: null });
    return sandboxSettings?.enabled === true;
  } catch { return false; }
}

// Re-scan the guest and keep the user's enable/disable choices. Waking a stopped sandbox is
// expected (it boots in seconds); `onlyIfRunning` is for hot paths that must not start the VM.
export async function refreshSandboxSkills({ onlyIfRunning = false } = {}) {
  const current = await loadAgentSkills();
  if (!await isSandboxEnabled()) return current;
  if (onlyIfRunning && (await sandboxRequest("status").catch(() => null))?.state !== "running") return current;
  return saveAgentSkills(mergeScannedSkills(current, await scanSandboxSkills()));
}

function matchSkill(skills, query) {
  const wanted = String(query || "").trim().replace(/^\/+/, "").toLowerCase();
  if (!wanted) return null;
  return skills.find(skill => skill.path.toLowerCase() === wanted)
    || skills.find(skill => skill.name.toLowerCase() === wanted)
    || skills.find(skill => skill.file.toLowerCase() === wanted)
    || null;
}

// The skill_load tool: full SKILL.md plus where its bundled files live.
export async function loadSandboxSkill({ name, path } = {}) {
  const query = path || name;
  let agentSkills = await loadAgentSkills();
  let skill = matchSkill(agentSkills.skills, query);
  if (!skill) {
    agentSkills = await refreshSandboxSkills();
    skill = matchSkill(agentSkills.skills, query);
  }
  if (!skill) {
    return { error: `Skill ${JSON.stringify(query)} was not found in ${SANDBOX_SKILLS_DIR}`, availableSkills: agentSkills.skills.map(item => item.name), hint: "Install it first, for example: npx skills add -g <source> (needs Node.js and network access in the sandbox)." };
  }
  const file = await runSandboxOperation("read_file", { path: skill.file });
  if (file.error) return { error: file.error };
  return {
    name: skill.name, path: skill.path, directory: skill.directory, file: skill.file,
    content: file.content,
    note: `Relative paths in this skill resolve against ${skill.directory}. Run bundled scripts with sandbox_exec using cwd ${JSON.stringify(skill.directory)}, and read bundled files with sandbox_read_file. Do not reload this skill in the same conversation.`
  };
}
