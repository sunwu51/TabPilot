import { describe, expect, it } from "vitest";
import { buildSkillsSystemPrompt, mergeScannedSkills, normalizeAgentSkills } from "./skills";
import { parseSkillMarkdown, parseSkillScan } from "./sandboxSkills";

const ROOT = "/root/.agents/skills";
const scan = (file, text) => `\n\u0001SKILL\u0001${ROOT}/${file}\n${text}\n`;

describe("sandbox skills", () => {
  it("parses front matter with quotes, block scalars and continuations", () => {
    const { header, body } = parseSkillMarkdown("---\nname: \"web-design\"\ndescription: >\n  Build pages\n  with care\nlicense: MIT\nmetadata:\n  author: me\n---\n# Title\nBody");
    expect(header).toEqual({ name: "web-design", description: "Build pages with care", license: "MIT", metadata: "author: me" });
    expect(body).toBe("# Title\nBody");
  });

  it("builds an index from the sandbox scan and falls back to the directory name", () => {
    const skills = parseSkillScan(
      scan("web-design/SKILL.md", "---\nname: web-design\ndescription: Design web pages\n---\nbody") +
      scan("group/data/SKILL.md", "# Data\n\nAnalyse CSV files.") +
      "\n\u0001SKILL\u0001/etc/passwd\nroot", ROOT);
    expect(skills).toHaveLength(2);
    expect(skills[0]).toMatchObject({ path: "web-design", name: "web-design", description: "Design web pages", directory: `${ROOT}/web-design`, file: `${ROOT}/web-design/SKILL.md` });
    expect(skills[1]).toMatchObject({ path: "group/data", name: "data", description: "Analyse CSV files." });
  });

  it("lists only enabled skills, reads full content on demand, and is empty without the sandbox", () => {
    const index = mergeScannedSkills(undefined, parseSkillScan(scan("a/SKILL.md", "---\nname: a\ndescription: Do A\n---") + scan("b/SKILL.md", "---\nname: b\ndescription: Do B\n---")));
    const disabled = mergeScannedSkills({ ...index, skills: index.skills.map(skill => skill.path === "b" ? { ...skill, enabled: false } : skill) }, parseSkillScan(scan("a/SKILL.md", "---\nname: a\n---") + scan("b/SKILL.md", "---\nname: b\n---")));
    expect(disabled.skills.find(skill => skill.path === "b").enabled).toBe(false);
    const prompt = buildSkillsSystemPrompt(index);
    expect(prompt).toContain(ROOT);
    expect(prompt).toContain('name="a"');
    expect(prompt).toContain("skill_load");
    expect(prompt).not.toContain("tools.mcp.skill_bridge");
    expect(buildSkillsSystemPrompt(disabled)).not.toContain('name="b"');
  });

  it("always tells the agent skills are sandbox-based and how to install them", () => {
    const empty = buildSkillsSystemPrompt({ source: "sandbox", skills: [] });
    expect(empty).toContain("No skills are installed yet");
    expect(empty).toContain("npx -y skills add -g");
    expect(empty).toContain(ROOT);
    const disabled = buildSkillsSystemPrompt({ source: "sandbox", skills: [] }, { sandboxEnabled: false });
    expect(disabled).toContain("sandbox is currently disabled");
    expect(disabled).not.toContain("npx");
  });

  it("drops indexes saved by the old skill-bridge integration", () => {
    expect(normalizeAgentSkills({ serverUrl: "http://localhost:5151/mcp", skills: [{ path: "x", name: "x" }] }).skills).toEqual([]);
  });
});
