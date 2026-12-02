/* global chrome */
import { SANDBOX_SKILLS_DIR } from "../sandbox/shared";

const STORAGE_KEY = "agentSkills";
const SOURCE = "sandbox";

export const EMPTY_AGENT_SKILLS = {
  source: SOURCE,
  loadedAt: 0,
  skills: []
};

export async function loadAgentSkills() {
  const result = await chrome.storage.local.get({ [STORAGE_KEY]: EMPTY_AGENT_SKILLS });
  return normalizeAgentSkills(result[STORAGE_KEY]);
}

export async function saveAgentSkills(agentSkills) {
  const normalized = normalizeAgentSkills(agentSkills);
  await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  return normalized;
}

// Only name + description (plus any extra front matter) are exposed up front. The full SKILL.md
// is read on demand with the skill_load tool, so the prompt stays small however many skills exist.
export function buildSkillsSystemPrompt(agentSkills, { sandboxEnabled = true } = {}) {
  const enabledSkills = normalizeAgentSkills(agentSkills).skills.filter(skill => skill.enabled);
  const what = `- "Skills" (agent skills, SKILL.md packages) in this app live and run only inside the user's local Linux sandbox, in ${SANDBOX_SKILLS_DIR} (= ~/.agents/skills). They are not browser extensions, MCP servers or files on the user's computer.\n`;
  if (!sandboxEnabled) {
    return (
      `\n\nSkills:\n` + what +
      `- The Linux sandbox is currently disabled, so no skills are available and you cannot install any. If the user asks to add or use a skill, tell them to enable it first (open the Linux sandbox page, tick "Enable Linux sandbox", turn on network access to install skills, and save), then retry. Do not look for other ways to install skills.\n`
    );
  }
  const install =
    `- To add a skill the user asks for (for example "install the hyperframes skill"): enable the sandbox tools with tool_list_group("sandbox") if needed, make sure Node.js exists (node -v; if missing install it, Alpine: apk add nodejs npm, Debian: apt-get update && apt-get install -y nodejs npm; use background:true and poll with sandbox_job for slow installs), then run \`npx -y skills add -g <owner/repo or source>\` with sandbox_exec (add --yes, or use interactive:true if it prompts). If the exact source is unknown, search with \`npx -y skills find <keyword>\` or ask the user. It installs into ${SANDBOX_SKILLS_DIR}. Installation needs the sandbox network switch to be on; if a command fails for lack of network, tell the user to enable network access in the sandbox settings. Verify with ls ${SANDBOX_SKILLS_DIR}, then call skill_load on the new skill; it is also listed here from the next message on.\n`;
  if (enabledSkills.length === 0) {
    return `\n\nSkills:\n` + what + `- No skills are installed yet.\n` + install;
  }

  const lines = enabledSkills.map(skill => {
    const parts = [`path=${JSON.stringify(skill.path)}`, `name=${JSON.stringify(skill.name)}`];
    if (skill.description) parts.push(`description=${JSON.stringify(skill.description.slice(0, 1024))}`);
    for (const [key, value] of Object.entries(skill.header || {})) {
      if (!value || key === "name" || key === "description") continue;
      parts.push(`${key}=${JSON.stringify(String(value).slice(0, 200))}`);
    }
    return `- ${parts.join("; ")}`;
  });

  return (
    `\n\nSkills:\n` + what +
    `Installed skills:\n${lines.join("\n")}\n` +
    `- When a task matches one of these skills, call skill_load({ path }) to read its full SKILL.md before acting; follow it, and do not rely on the summary alone.\n` +
    `- If a skill's full content is already in the current conversation, reuse it and do not load it again unless the user asks to reload.\n` +
    `- A skill's scripts and reference files live in its directory inside the sandbox. Run them with the sandbox_exec tool (use cwd = the skill directory returned by skill_load) and read them with sandbox_read_file; enable these tools with tool_list_group("sandbox") if they are not available yet.\n` +
    install
  );
}

export function normalizeAgentSkills(agentSkills) {
  // Indexes written by the old skill-bridge integration describe a server, not the sandbox; drop them.
  const current = agentSkills?.source === SOURCE;
  const rawSkills = current && Array.isArray(agentSkills?.skills) ? agentSkills.skills : [];

  const seen = new Set();
  const skills = rawSkills
    .map(skill => ({
      path: normalizeRelativePath(skill?.path || ""),
      file: String(skill?.file || ""),
      directory: String(skill?.directory || ""),
      name: String(skill?.name || ""),
      description: String(skill?.description || ""),
      enabled: skill?.enabled !== false,
      header: normalizeHeader(skill?.header)
    }))
    .filter(skill => skill.path && skill.file && !seen.has(skill.path) && seen.add(skill.path))
    .sort((left, right) => left.path.localeCompare(right.path));

  return {
    source: SOURCE,
    loadedAt: current ? Number(agentSkills?.loadedAt) || 0 : 0,
    skills
  };
}

// Replace the index with a fresh scan while remembering which skills the user switched off.
export function mergeScannedSkills(current, scanned) {
  const normalizedCurrent = normalizeAgentSkills(current);
  const enabledByPath = new Map(normalizedCurrent.skills.map(skill => [skill.path, skill.enabled]));
  return normalizeAgentSkills({
    source: SOURCE,
    loadedAt: Date.now(),
    skills: (scanned || []).map(skill => ({ ...skill, enabled: enabledByPath.get(normalizeRelativePath(skill?.path || "")) !== false }))
  });
}

export function mergeSkillEnabled(agentSkills, skillPath, enabled) {
  const normalized = normalizeAgentSkills(agentSkills);
  const normalizedPath = normalizeRelativePath(skillPath);
  return normalizeAgentSkills({
    ...normalized,
    skills: normalized.skills.map(skill => skill.path === normalizedPath
      ? { ...skill, enabled: !!enabled }
      : skill)
  });
}

function normalizeHeader(header) {
  if (!header || typeof header !== "object") return {};
  const normalized = {};
  for (const [key, value] of Object.entries(header)) {
    if (!key || value == null || value === "") continue;
    normalized[String(key)] = String(value);
  }
  return normalized;
}

function normalizeRelativePath(path) {
  return String(path || "").trim().replace(/\\/g, "/").replace(/^\.?\//, "");
}
