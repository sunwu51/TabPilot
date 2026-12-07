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

function lastText(messages) {
  const last = messages[messages.length - 1];
  if (typeof last?.content === "string") return last.content;
  return (last?.content || []).filter(block => block?.type === "text").map(block => block.text).join("\n");
}

describe("AgentPanel steering a queued message", () => {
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
      sessions_index: [{ id: "a", title: "会话甲", updatedAt: 1, startedAt: 1, manualTitle: true }],
      agent_last_active_session_id: "a",
      session_a: { messages: [{ role: "user", content: "甲的消息" }] },
      llmConfig: {
        activeLlmModelId: "model_test",
        llmModels: [{ id: "model_test", apiType: "openai-chat-completions", baseUrl: "https://example.com/v1", apiKey: "test", model: "test" }]
      }
    });
  });

  async function startRunAndQueue(queuedText) {
    render(<AgentPanel />);
    await screen.findByText("甲的消息", { selector: ".chat-bubble-user" });
    const input = screen.getByPlaceholderText(/输入消息/);
    fireEvent.change(input, { target: { value: "先做这个" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: queuedText } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText(queuedText, { selector: ".chat-queued-text" });
    return mocks.streamChat.mock.calls[0][2];
  }

  it("skips tool calls that have not started and sends the queued message next", async () => {
    const callbacks = await startRunAndQueue("改成做那个");
    fireEvent.click(screen.getByRole("button", { name: "引导" }));
    expect(await screen.findByRole("button", { name: "引导中…" })).toBeDisabled();

    await act(async () => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "t1", name: "tool_list_group", args: { group: "tabs" } }]
      });
    });

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const sentMessages = mocks.streamChat.mock.calls[1][1];
    expect(lastText(sentMessages)).toContain("改成做那个");
    const toolResult = sentMessages.find(message => message.role === "tool" && message.tool_call_id === "t1");
    expect(JSON.stringify(toolResult?.content)).toContain("Not run");
    expect(screen.queryByText("改成做那个", { selector: ".chat-queued-text" })).not.toBeInTheDocument();
  });

  it("declines a pending question so the queued message can go out", async () => {
    const callbacks = await startRunAndQueue("别问了，直接做");
    await act(async () => {
      void callbacks.onDone({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "ask", name: "request_user_input", args: { questions: [{ id: "q", question: "选哪个？", options: [{ label: "左" }, { label: "右" }] }] } }]
      });
    });
    await screen.findByText("选哪个？");
    fireEvent.click(screen.getByRole("button", { name: "引导" }));

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("选哪个？")).not.toBeInTheDocument();
    expect(lastText(mocks.streamChat.mock.calls[1][1])).toContain("别问了，直接做");
  });
});
