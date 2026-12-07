import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ensureSettingsMigrated,
  migrateModelProfilesV2,
  SETTINGS_SCHEMA_VERSION,
  SETTINGS_SCHEMA_VERSION_KEY
} from "./migrations";

const getChrome = () => globalThis.chrome;

describe("settings migrations", () => {
  beforeEach(() => {
    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(),
          set: vi.fn()
        }
      }
    };
  });

  it("moves legacy model fields into profile arrays and removes old keys", async () => {
    getChrome().storage.local.get.mockResolvedValueOnce({
      [SETTINGS_SCHEMA_VERSION_KEY]: 1,
      llmConfig: {
        apiType: "anthropic",
        baseUrl: "https://api.example/messages",
        apiKey: "llm-token",
        model: "claude-test",
        imageBaseUrl: "https://api.example/v1",
        imageApiKey: "img-token",
        imageApiProtocol: "chat_completions",
        imageModel: "image-test"
      }
    });

    const result = await ensureSettingsMigrated();

    expect(result).toEqual({ migrated: true, version: SETTINGS_SCHEMA_VERSION });
    const setCall = getChrome().storage.local.set.mock.calls[0][0];
    expect(setCall[SETTINGS_SCHEMA_VERSION_KEY]).toEqual(SETTINGS_SCHEMA_VERSION);
    expect(setCall.llmConfig).toEqual(
      expect.objectContaining({
        activeLlmModelId: "llm_legacy",
        llmModels: [
          expect.objectContaining({
            id: "llm_legacy",
            name: "claude-test",
            apiType: "anthropic",
            baseUrl: "https://api.example/messages",
            apiKey: "llm-token",
            model: "claude-test"
          })
        ],
        modelContextLimitTokens: 200000,
        firstPacketTimeoutSeconds: 20,
        // Unset flags default to on.
        supportsImageInput: true,
        supportsToolImageInput: true,
        reasoningEffort: "default",
        omitThinkingFromRequests: false,
        activeImageModelId: expect.stringMatching(/^img_image_test_[a-f0-9]{6}$/),
        imageModels: [
          expect.objectContaining({
            id: expect.stringMatching(/^img_image_test_[a-f0-9]{6}$/),
            name: "image-test",
            imageBaseUrl: "https://api.example/v1",
            imageApiKey: "img-token",
            imageApiProtocol: "chat_completions",
            imageModel: "image-test"
          })
        ]
      })
    );
  });

  it("keeps explicitly cleared image profiles empty during migration", () => {
    expect(migrateModelProfilesV2({
      imageModels: [],
      activeImageModelId: "",
      imageBaseUrl: "https://api.example/v1",
      imageApiKey: "img-token",
      imageModel: "image-test"
    })).toMatchObject({
      activeLlmModelId: "",
      llmModels: [],
      activeImageModelId: "",
      imageModels: []
    });
  });

  it("removes the retired OpenCode profile from existing v2 settings", async () => {
    getChrome().storage.local.get.mockResolvedValueOnce({
      [SETTINGS_SCHEMA_VERSION_KEY]: 2,
      llmConfig: {
        activeLlmModelId: "llm_opencode_zen_big_pickle",
        llmModels: [
          { id: "llm_opencode_zen_big_pickle", name: "OpenCode Zen Big Pickle", baseUrl: "https://opencode.ai/zen/v1/chat/completions", model: "big-pickle", requiresApiKey: false },
          { id: "llm_custom", name: "Custom", baseUrl: "https://api.example.com/v1", apiKey: "secret", model: "custom-model" }
        ],
        keywordSummaryUseCustomModel: true,
        keywordSummaryModelId: "llm_opencode_zen_big_pickle"
      }
    });

    await expect(ensureSettingsMigrated()).resolves.toEqual({ migrated: true, version: SETTINGS_SCHEMA_VERSION });
    expect(getChrome().storage.local.set).toHaveBeenCalledWith(expect.objectContaining({
      llmConfig: expect.objectContaining({
        activeLlmModelId: "llm_custom",
        llmModels: [
          expect.objectContaining({ id: "llm_custom" })
        ],
        keywordSummaryModelId: "llm_custom"
      })
    }));
  });

  it("removes LLM7 from existing v4 settings and uses the active model for keyword summaries", async () => {
    getChrome().storage.local.get.mockResolvedValueOnce({
      [SETTINGS_SCHEMA_VERSION_KEY]: 4,
      llmConfig: {
        activeLlmModelId: "llm_custom",
        llmModels: [
          { id: "llm_llm7_default", name: "Free", baseUrl: "https://api.llm7.io", model: "default", requiresApiKey: false },
          { id: "llm_custom", name: "Custom", baseUrl: "https://api.example.com/v1", apiKey: "secret", model: "custom-model" }
        ],
        keywordSummaryUseCustomModel: false,
        keywordSummaryModelId: "llm_llm7_default"
      }
    });

    await expect(ensureSettingsMigrated()).resolves.toEqual({ migrated: true, version: SETTINGS_SCHEMA_VERSION });
    expect(getChrome().storage.local.set).toHaveBeenCalledWith(expect.objectContaining({
      llmConfig: expect.objectContaining({
        activeLlmModelId: "llm_custom",
        keywordSummaryModelId: "llm_custom",
        llmModels: [
          expect.objectContaining({ id: "llm_custom" })
        ]
      })
    }));
  });
});
