import { afterEach, describe, expect, it, vi } from "vitest";
import { API_TYPES } from "./config";
import { fetchModelIds, groupProviders, modelsUrl, providerLabel, withProviderIds } from "./modelProviders";
import { normalizeStoredModelConfig } from "./modelProfiles";

afterEach(() => vi.unstubAllGlobals());

describe("model providers", () => {
  it.each([
    ["", "/v1/models"],
    ["/v1/", "/v1/models"],
    ["/openai/v1/chat/completions/", "/openai/v1/models"],
    ["/v1/responses?version=1", "/v1/models?version=1"],
    ["/anthropic/messages", "/anthropic/models"]
  ])("resolves the model list for %s", (path, expected) => {
    expect(modelsUrl("https://example.com" + path).href).toBe("https://example.com" + expected);
  });

  it("keeps credentials and subscriptions separate and preserves IDs after storage", () => {
    const connection = { baseUrl: "https://api.example.com", apiKey: "key", model: "a" };
    const subscription = { apiType: API_TYPES.OPENAI_SUBSCRIPTION, credentialId: "account", model: "b" };
    const profiles = withProviderIds([
      { ...connection, id: "a" }, { ...connection, id: "b", model: "b" },
      { ...connection, id: "c", apiKey: "other" },
      { ...subscription, id: "d" }, { ...subscription, id: "e", model: "c" }
    ]);
    const stored = normalizeStoredModelConfig({ llmModels: profiles });
    expect(groupProviders(stored.llmModels).map(group => group.models.length)).toEqual([2, 1, 2]);
    expect(stored.llmModels[1].providerId).toEqual(profiles[0].providerId);
    expect(providerLabel("http://localhost:11434")).toBe("localhost:11434");
    expect(providerLabel("https://api.example.com.cn")).toBe("example");
  });

  it("paginates Anthropic lists with the configured key and discards duplicate IDs", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: "a" }], has_more: true, last_id: "a" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: "a" }, { id: "b" }] }) });
    vi.stubGlobal("fetch", fetch);
    const connection = { apiType: API_TYPES.ANTHROPIC, baseUrl: "https://example.com/v1/messages", apiKey: "key" };
    expect(await fetchModelIds(connection)).toEqual(["a", "b"]);
    expect(fetch.mock.calls[1][0]).toBe("https://example.com/v1/models?after_id=a");
    expect(fetch.mock.calls[1][1].headers["x-api-key"]).toBe("key");
  });
});
