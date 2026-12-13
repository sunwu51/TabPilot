/* global chrome */
/* eslint-disable react/prop-types */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetChromeMock } from "../../test/setup";

vi.mock("@sunwu51/camel-ui", () => ({
  Button: ({ children, onPress, isDisabled, className }) => (
    <button type="button" onClick={onPress} disabled={isDisabled} className={className}>{children}</button>
  ),
  Checkbox: ({ children, isSelected, onChange }) => (
    <label><input type="checkbox" checked={!!isSelected} onChange={(event) => onChange?.(event.target.checked)} />{children}</label>
  ),
  Dialog: ({ children }) => <div>{children}</div>,
  Card: ({ children, collapsible, className }) => <div className={className}>{children}{collapsible}</div>,
  Details: ({ children, title }) => <div><div>{title}</div>{children}</div>,
  Input: ({ label, defaultValue, onChange }) => (
    <label>{label}<input defaultValue={defaultValue} onChange={(event) => onChange?.(event.target.value)} /></label>
  ),
  Select: ({ label, items, defaultIndex, onSelectedItemChange }) => (
    <label>
      {label}
      <select
        defaultValue={defaultIndex !== undefined ? items[defaultIndex] : undefined}
        onChange={(event) => onSelectedItemChange?.({ selectedItem: event.target.value })}
      >
        {items.map((item, index) => <option key={index} value={item}>{item}</option>)}
      </select>
    </label>
  )
}));

vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }
}));

vi.mock("./MemoryManager", () => ({ default: () => null }));

const { default: SettingsDialog } = await import("./SettingsDialog");
const { LocaleProvider } = await import("../i18n");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SettingsDialog model forms", () => {
  it("does not claim unrelated sandbox runtime messages while settings stay open", async () => {
    resetChromeMock({});
    render(<LocaleProvider><SettingsDialog /></LocaleProvider>);
    await screen.findByText(/^(快捷入口|Quick Access)$/);
    const listeners = chrome.runtime.onMessage.addListener.mock.calls.map(([listener]) => listener);
    expect(listeners.length).toBeGreaterThan(0);
    for (const type of ["sandbox_manager", "sandbox_host"]) {
      for (const listener of listeners) {
        const response = listener({ type, action: "status" });
        expect(response?.then).toBeUndefined();
        expect(response).not.toBe(true);
      }
    }
  });

  it("imports only new filtered models, then edits the provider without changing profile IDs", async () => {
    const original = { id: "a", apiType: "openai-responses", baseUrl: "https://api.example.com/v1/responses", apiKey: "test", model: "alpha" };
    resetChromeMock({ llmConfig: { activeLlmModelId: "a", llmModels: [original] } });
    const fetchModels = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ data: ["alpha", "beta", "beta", "beta-mini", "gamma"].map(id => ({ id })) })
    });
    vi.stubGlobal("fetch", fetchModels);
    render(<LocaleProvider><SettingsDialog /></LocaleProvider>);
    fireEvent.click(await screen.findByText(/^(＋ 添加模型|[+] Add models)$/));
    fireEvent.click(screen.getByText(/^(拉取模型|Fetch models)$/));
    expect(await screen.findByText("beta")).toBeTruthy();
    expect(fetchModels).toHaveBeenCalledWith("https://api.example.com/v1/models",
      expect.objectContaining({ headers: { Authorization: "Bearer test" } }));
    expect(screen.getByRole("checkbox", { name: /alpha/ }).disabled).toBe(true);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "beta" } });
    fireEvent.click(screen.getByText(/全选搜索结果|Select results/));
    fireEvent.click(screen.getByText(/添加 2 个模型|Add 2 models/));
    await screen.findByLabelText(/^(编辑|Edit) beta-mini$/);
    const { llmConfig } = await chrome.storage.local.get("llmConfig");
    expect(llmConfig.activeLlmModelId).toBe("a");
    expect(llmConfig.llmModels.map(item => item.model)).toEqual(["alpha", "beta", "beta-mini"]);
    expect(new Set(llmConfig.llmModels.map(item => item.providerId)).size).toBe(1);
    fireEvent.click(screen.getByText(/编辑供应商|Edit provider/));
    fireEvent.change(screen.getByLabelText(/供应商名称|Provider name/), { target: { value: "example-team" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "updated" } });
    fireEvent.click(screen.getByText(/^(保存修改|Save changes)$/i));
    await screen.findByText("example-team");
    const updated = (await chrome.storage.local.get("llmConfig")).llmConfig.llmModels;
    expect(updated.map(item => item.id)).toEqual(llmConfig.llmModels.map(item => item.id));
    expect(updated.every(item => item.apiKey === "updated" && item.providerName === "example-team")).toBe(true);
  });

  it("discards stale discoveries when switching keys and falls back to manual entry on error", async () => {
    const original = { id: "a", baseUrl: "https://api.example.com", apiKey: "test", model: "alpha" };
    resetChromeMock({ llmConfig: { llmModels: [original] } });
    const request = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: "beta" }] }) })
      .mockResolvedValueOnce({ ok: false, status: 401 });
    vi.stubGlobal("fetch", request);
    render(<LocaleProvider><SettingsDialog /></LocaleProvider>);
    fireEvent.click(await screen.findByText(/^(＋ 添加模型|[+] Add models)$/));
    fireEvent.click(screen.getByText(/^(拉取模型|Fetch models)$/));
    fireEvent.click(await screen.findByText("beta"));
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "different" } });
    expect(screen.queryByText("beta")).toBeNull();
    fireEvent.click(screen.getByText(/^(拉取模型|Fetch models)$/));
    expect(await screen.findByRole("alert")).toHaveTextContent("401");
    fireEvent.change(screen.getByLabelText(/^(模型|Model)$/), { target: { value: "manual" } });
    fireEvent.click(screen.getByText(/^(添加|Add)$/));
    await screen.findByLabelText(/^(编辑|Edit) manual$/);
    const { llmConfig } = await chrome.storage.local.get("llmConfig");
    expect(llmConfig.llmModels[1].providerId).not.toBe(llmConfig.llmModels[0].providerId);
  });

  it("does not duplicate the LLM edit form when the image edit form re-renders", async () => {
    resetChromeMock({
      llmConfig: {
        activeLlmModelId: "llm_a",
        llmModels: [
          { id: "llm_a", name: "gpt-5.5", apiType: "openai-responses", baseUrl: "https://api.openai.com/v1/responses", apiKey: "sk-a", model: "gpt-5.5" },
          { id: "llm_b", name: "gpt-6-astra", apiType: "openai-responses", baseUrl: "https://api.openai.com/v1/responses", apiKey: "sk-b", model: "gpt-6-astra" }
        ],
        activeImageModelId: "img_a",
        imageModels: [
          { id: "img_a", name: "gpt-image-2", imageApiProtocol: "openai_builtin_image_gen", sourceLlmModelId: "llm_a", imageModel: "gpt-image-2" }
        ]
      }
    });
    const { container } = render(<LocaleProvider><SettingsDialog /></LocaleProvider>);

    fireEvent.click(await screen.findByLabelText(/^(编辑|Edit) gpt-5\.5$/));
    fireEvent.click(screen.getByLabelText(/^(编辑|Edit) gpt-image-2$/));
    const hostSelect = await screen.findByLabelText(/OpenAI (宿主模型|host model)/);

    // One LLM edit form plus one image edit form.
    const countModelForms = () => container.querySelectorAll(".settings-model-form").length;
    expect(countModelForms()).toBe(2);

    for (const option of ["gpt-6-astra (gpt-6-astra)", "gpt-5.5 (gpt-5.5)", "gpt-6-astra (gpt-6-astra)"]) {
      fireEvent.change(screen.getByLabelText(/OpenAI (宿主模型|host model)/), { target: { value: option } });
      expect(countModelForms()).toBe(2);
    }
    expect(screen.getAllByLabelText(/OpenAI (宿主模型|host model)/)).toEqual([hostSelect]);
  });
});
