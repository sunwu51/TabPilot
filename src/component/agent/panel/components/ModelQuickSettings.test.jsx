import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ModelQuickSettings from "./ModelQuickSettings";

const LABELS = {
  reasoningShortDefault: "默认",
  reasoningShortLow: "低",
  reasoningShortMedium: "中",
  reasoningShortHigh: "高",
  reasoningShortXhigh: "超高",
  reasoningShortMax: "最大",
  reasoningEffort: "思考强度",
  reasoningCustom: "自定义",
  reasoningCustomPlaceholder: "自定义值",
  reasoningCustomApply: "应用",
  modelContextLimit: "上下文大小"
};
const t = key => LABELS[key] || key;

const info = {
  model: "gpt-5.6-terra",
  reasoningEffort: "medium",
  modelContextLimitTokens: 400000,
  imageToolsEnabled: true,
  imageModel: "gemini-3-pro-image",
  llmModels: [
    { id: "a", name: "gpt-5.6-terra", apiType: "openai", baseUrl: "" },
    { id: "b", name: "claude-opus-5-5", apiType: "anthropic", baseUrl: "https://api.anthropic.com" }
  ],
  activeLlmModelId: "a",
  imageModels: [{ id: "img", name: "gemini-3-pro-image", imageApiProtocol: "generate", imageBaseUrl: "" }],
  activeImageModelId: "img"
};

function renderSettings(props = {}) {
  const handlers = {
    onToggle: vi.fn(),
    onSelectModel: vi.fn(),
    onReasoningChange: vi.fn(),
    onContextLimitChange: vi.fn()
  };
  render(<ModelQuickSettings info={info} t={t} open {...handlers} {...props} />);
  return handlers;
}

describe("ModelQuickSettings", () => {
  it("shows model, reasoning effort, and image status on the trigger without the image model name", () => {
    render(<ModelQuickSettings info={info} t={t} open={false} onToggle={() => {}} onSelectModel={() => {}} onReasoningChange={() => {}} onContextLimitChange={() => {}} />);
    const trigger = screen.getByRole("button", { expanded: false });
    expect(trigger.textContent).toContain("gpt-5.6-terra");
    expect(trigger.textContent).toContain("中");
    expect(trigger.textContent).not.toContain("gemini-3-pro-image");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("changes reasoning effort and context size with the sliders", () => {
    const handlers = renderSettings();
    const [reasoning, context] = screen.getAllByRole("slider");
    expect(reasoning.value).toBe("2");
    expect(context.value).toBe("1");

    fireEvent.change(reasoning, { target: { value: "4" } });
    expect(handlers.onReasoningChange).toHaveBeenCalledWith("xhigh");

    fireEvent.change(context, { target: { value: "2" } });
    expect(handlers.onContextLimitChange).toHaveBeenCalledWith(1000000);
  });

  it("applies a custom reasoning effort", () => {
    const handlers = renderSettings();
    fireEvent.change(screen.getByPlaceholderText("自定义值"), { target: { value: "turbo" } });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    expect(handlers.onReasoningChange).toHaveBeenCalledWith("turbo");
  });

  it("searches across providers", () => {
    const handlers = renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "gpt-5.6-terra" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "OPUS" } });
    fireEvent.click(screen.getByRole("button", { name: /claude-opus-5-5.*anthropic/ }));
    expect(handlers.onSelectModel).toHaveBeenCalledWith("llm", "b");
  });

  it("shows the provider first even for one connection, then its model IDs", () => {
    const model = { ...info.llmModels[1], providerName: "Team", model: "claude-id" };
    const handlers = renderSettings({ info: { ...info, llmModels: [model] } });
    fireEvent.click(screen.getByRole("button", { name: "gpt-5.6-terra" }));
    expect(screen.queryByText("claude-id")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Team/ }));
    expect(screen.getByRole("button", { name: "claude-id" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /返回|Back/ }));
    expect(screen.queryByText("claude-id")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Team/ }));
    fireEvent.click(screen.getByRole("button", { name: "claude-id" }));
    expect(handlers.onSelectModel).toHaveBeenCalledWith("llm", "b");
  });

  it("opens the model picker from the model name and selects language or image models", () => {
    const handlers = renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "gpt-5.6-terra" }));
    fireEvent.click(screen.getByRole("button", { name: /anthropic/ }));
    fireEvent.click(screen.getByRole("button", { name: "claude-opus-5-5" }));
    expect(handlers.onSelectModel).toHaveBeenCalledWith("llm", "b");

    fireEvent.click(screen.getByRole("button", { name: "gpt-5.6-terra" }));
    fireEvent.click(screen.getByRole("button", { name: "gemini-3-pro-image" }));
    expect(handlers.onSelectModel).toHaveBeenCalledWith("image", "img");
  });
});
