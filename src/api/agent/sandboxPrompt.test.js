import { describe, expect, it } from "vitest";
import { buildSandboxSystemPrompt } from "./sandboxPrompt";

describe("buildSandboxSystemPrompt", () => {
  it("is empty when the sandbox is disabled", () => {
    expect(buildSandboxSystemPrompt({ sandboxEnabled: false })).toBe("");
    expect(buildSandboxSystemPrompt()).toBe("");
  });

  it("describes usage, isolation, file transfer and the upload limit when enabled", () => {
    const prompt = buildSandboxSystemPrompt({ sandboxEnabled: true });
    expect(prompt).toContain("Linux sandbox:");
    expect(prompt).toContain("sandbox_exec");
    expect(prompt).toContain("cannot see the user's computer");
    expect(prompt).toContain("512 MiB");
  });
});
