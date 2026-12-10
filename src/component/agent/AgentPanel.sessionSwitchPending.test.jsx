/* global chrome */
/* eslint-disable react/prop-types */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ streamChat: vi.fn() }));

vi.mock("../../api/llm", async (importOriginal) => ({
  ...await importOriginal(),
  streamChat: mocks.streamChat
}));
vi.mock("@sunwu51/camel-ui", () => ({
  Button: ({ children, onPress, isDisabled, ...props }) => (
    <button type="button" onClick={onPress} disabled={isDisabled} {...props}>{children}</button>
  ),
  Card: ({ children, className }) => <div className={className}>{children}</div>,
  Dialog: ({ trigger }) => <>{trigger}</>
}));
vi.mock("./McpConfig", () => ({ default: () => null }));
vi.mock("./UserProfilePanel", () => ({ default: () => null }));
vi.mock("./SkillsConfig", () => ({ default: () => null }));

import AgentPanel from "./AgentPanel";
import { resetChromeMock } from "../../../test/setup";

/** Real Chrome notifies storage.onChanged after every write; the shared mock does not. */
function emulateStorageOnChanged() {
  const listeners = [];
  chrome.storage.onChanged.addListener = vi.fn(listener => listeners.push(listener));
  chrome.storage.onChanged.removeListener = vi.fn(listener => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  });
  const originalGet = chrome.storage.local.get;
  const delay = () => new Promise(resolve => setTimeout(resolve, 2));
  chrome.storage.local.get = vi.fn(async (keys, callback) => {
    await delay();
    const result = await originalGet(keys);
    callback?.(result);
    return result;
  });
  const originalSet = chrome.storage.local.set;
  chrome.storage.local.set = vi.fn(async (items, callback) => {
    const before = await originalGet(Object.keys(items || {}));
    await delay();
    await originalSet(items, callback);
    const changes = Object.fromEntries(Object.entries(items || {}).map(([key, value]) => [
      key,
      { oldValue: before[key], newValue: JSON.parse(JSON.stringify(value)) }
    ]));
    setTimeout(() => listeners.forEach(listener => listener(changes, "local")), 0);
  });
}

describe("AgentPanel pending cards across session switches", () => {
  afterEach(cleanup);
  beforeAll(() => {
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    Element.prototype.scrollIntoView = vi.fn();
    globalThis.requestAnimationFrame = callback => setTimeout(() => callback(0), 0);
    globalThis.cancelAnimationFrame = id => clearTimeout(id);
  });

  beforeEach(() => {
    mocks.streamChat.mockReset().mockReturnValue(vi.fn());
    resetChromeMock({
      sessions_index: [
        { id: "a", title: "会话甲", updatedAt: 2, startedAt: 2, manualTitle: true },
        { id: "b", title: "会话乙", updatedAt: 1, startedAt: 1, manualTitle: true }
      ],
      agent_last_active_session_id: "a",
      session_a: { messages: [{ role: "user", content: "甲的消息" }] },
      session_b: { messages: [{ role: "user", content: "乙的消息" }] },
      llmConfig: {
        activeLlmModelId: "model_test",
        llmModels: [{ id: "model_test", apiType: "openai-chat-completions", baseUrl: "https://example.com/v1", apiKey: "test", model: "test" }]
      }
    });
    emulateStorageOnChanged();
  });

  async function startRun() {
    render(<AgentPanel />);
    await screen.findByText("甲的消息", { selector: ".chat-bubble-user" });
    fireEvent.change(screen.getByPlaceholderText(/输入消息/), { target: { value: "开始" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    return mocks.streamChat.mock.calls[0][2];
  }

  async function switchTo(title, marker) {
    fireEvent.click(screen.getByTitle("历史"));
    fireEvent.click(await screen.findByText(title, { selector: ".chat-history-item-title" }));
    await screen.findByText(marker, { selector: ".chat-bubble-user" });
  }

  it("keeps history open after deleting the active session and its replacement", async () => {
    render(<AgentPanel />);
    await screen.findByText("甲的消息", { selector: ".chat-bubble-user" });
    const historyToggle = screen.getByTitle("历史");
    fireEvent.click(historyToggle);

    fireEvent.click(await screen.findByRole("button", { name: "删除会话 会话甲" }));
    await screen.findByText("乙的消息", { selector: ".chat-bubble-user" });
    expect(historyToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("会话甲", { selector: ".chat-history-item-title" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "删除会话 会话乙" }));
    await screen.findByText("新会话", { selector: ".chat-title-row .chat-session-title-text" });
    expect(screen.queryByText("会话乙", { selector: ".chat-history-item-title" })).not.toBeInTheDocument();
    expect(historyToggle).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the user input card after switching away and back", async () => {
    const callbacks = await startRun();
    act(() => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "ask", name: "request_user_input", args: { questions: [{ id: "q", question: "选哪个？", options: [{ label: "左" }, { label: "右" }] }] } }]
      });
    });
    await screen.findByText("选哪个？");
    await switchTo("会话乙", "乙的消息");
    expect(screen.queryByText("选哪个？")).not.toBeInTheDocument();
    await switchTo("会话甲", "开始");
    expect(await screen.findByText("选哪个？")).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.getByText("选哪个？")).toBeInTheDocument();
  });

  it("keeps the plan panel after switching away and back", async () => {
    const callbacks = await startRun();
    act(() => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "plan", name: "plan_create_for_session", args: { title: "甲的计划", steps: [{ title: "第一步" }] } }]
      });
    });
    fireEvent.click(await screen.findByRole("button", { name: "OK，开始实施" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    expect(screen.getByText("甲的计划", { selector: ".session-plan-title" })).toBeInTheDocument();
    await switchTo("会话乙", "乙的消息");
    await switchTo("会话甲", "开始");
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.getByText("甲的计划", { selector: ".session-plan-title" })).toBeInTheDocument();
  });
});

describe("AgentPanel pending cards arriving while away", () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.streamChat.mockReset().mockReturnValue(vi.fn());
    resetChromeMock({
      sessions_index: [
        { id: "a", title: "会话甲", updatedAt: 2, startedAt: 2, manualTitle: true },
        { id: "b", title: "会话乙", updatedAt: 1, startedAt: 1, manualTitle: true }
      ],
      agent_last_active_session_id: "a",
      session_a: { messages: [{ role: "user", content: "甲的消息" }] },
      session_b: { messages: [{ role: "user", content: "乙的消息" }] },
      llmConfig: {
        activeLlmModelId: "model_test",
        llmModels: [{ id: "model_test", apiType: "openai-chat-completions", baseUrl: "https://example.com/v1", apiKey: "test", model: "test" }]
      }
    });
    emulateStorageOnChanged();
  });

  async function startAndLeave() {
    render(<AgentPanel />);
    await screen.findByText("甲的消息", { selector: ".chat-bubble-user" });
    fireEvent.change(screen.getByPlaceholderText(/输入消息/), { target: { value: "开始" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTitle("历史"));
    fireEvent.click(await screen.findByText("会话乙", { selector: ".chat-history-item-title" }));
    await screen.findByText("乙的消息", { selector: ".chat-bubble-user" });
    return mocks.streamChat.mock.calls[0][2];
  }

  async function goBack() {
    fireEvent.click(screen.getByTitle("历史"));
    fireEvent.click(await screen.findByText("会话甲", { selector: ".chat-history-item-title" }));
    await screen.findByText("开始", { selector: ".chat-bubble-user" });
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  it("shows a user input request that arrived while away", async () => {
    const callbacks = await startAndLeave();
    await act(async () => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "ask", name: "request_user_input", args: { questions: [{ id: "q", question: "选哪个？", options: [{ label: "左" }, { label: "右" }] }] } }]
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(screen.queryByText("选哪个？")).not.toBeInTheDocument();
    await goBack();
    expect(screen.getByText("选哪个？")).toBeInTheDocument();
  });

  it("shows a plan that was updated while away", async () => {
    const callbacks = await startAndLeave();
    await act(async () => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "plan", name: "plan_create_for_session", args: { title: "甲的计划", steps: [{ title: "第一步" }] } }]
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await goBack();
    fireEvent.click(await screen.findByRole("button", { name: "OK，开始实施" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const second = mocks.streamChat.mock.calls[1][2];
    await act(async () => {
      void second.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "upd", name: "plan_update_for_session", args: { stepIndex: 0, status: "in_progress" } }]
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByTitle("历史"));
    fireEvent.click(await screen.findByText("会话乙", { selector: ".chat-history-item-title" }));
    await screen.findByText("乙的消息", { selector: ".chat-bubble-user" });
    await goBack();
    expect(screen.getByText("甲的计划", { selector: ".session-plan-title" })).toBeInTheDocument();
  });
});
