/* global chrome */
/* eslint-disable react/prop-types */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetChromeMock } from "../../../test/setup";
import { buildResponsesRequestInput } from "../../api/llm/providers/openai-responses";
import AgentPanel from "./AgentPanel";

const mocks = vi.hoisted(() => ({ streamChat: vi.fn() }));
vi.mock("../../api/llm", async importOriginal => ({ ...await importOriginal(), streamChat: mocks.streamChat }));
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

describe("AgentPanel audio input", () => {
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
      session_a: { messages: [{ role: "user", content: "旧消息" }] },
      llmConfig: {
        activeLlmModelId: "astra",
        llmModels: [{
          id: "astra", apiType: "openai-responses", baseUrl: "https://example.com/v1",
          apiKey: "test", model: "openai/gpt-6.3-astra"
        }]
      }
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("stages a selected clip and sends the native audio-only request only on Send", async () => {
    const { container } = render(<AgentPanel />);
    await screen.findByRole("button", { name: "按住录音" });
    fireEvent.click(screen.getByRole("button", { name: "添加附件" }));
    const audioOption = screen.getByRole("button", { name: "音频" });
    expect(audioOption.querySelector("svg")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "授权麦克风" })).not.toBeInTheDocument();
    const input = container.querySelector('input[accept*="audio/webm"]');
    const click = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: "音频" }));
    expect(click).toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File(["audio"], "voice.webm", { type: "audio/webm" })] } });
    await screen.findByText("voice.webm");
    expect(container.querySelector(".chat-input-audio-item audio")).toHaveAttribute("src", "data:audio/webm;base64,YXVkaW8=");
    expect(screen.getByRole("button", { name: "播放音频" })).toBeEnabled();
    expect(mocks.streamChat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [config, messages] = mocks.streamChat.mock.calls[0];
    expect(config.model).toBe("openai/gpt-6.3-astra");
    expect(buildResponsesRequestInput(messages, { supportsAudioInput: true }).input.at(-1)).toMatchObject({
      type: "message", role: "user",
      content: [{ type: "input_audio", audio_url: "data:audio/webm;base64,YXVkaW8=" }]
    });
    expect(container.querySelector(".chat-user-audio button")).not.toBeNull();
  });
  it("automatically hydrates saved history and reuses audio for play and native requests", async () => {
    const urls = ["data:audio/webm;base64,YXVkaW8=", "data:audio/webm;base64,Yg=="];
    const refs = ["aud_a01", "aud_b02"];
    const keys = refs.map(ref => `session_audio_a:${ref}`);
    await chrome.storage.local.set({
      session_a: { audioKeys: keys, messages: refs.map((audioDataRef, i) => ({
        role: "user", content: [{ type: "audio", ...(i === 0 ? { audioDataRef, mediaType: "audio/webm" } : { source: { type: "session_audio", ref: audioDataRef, media_type: "audio/webm" } }), fileName: `voice-${i}.webm`, durationMs: 2500 }]
      })) },
      ...Object.fromEntries(keys.map((key, i) => [key, urls[i]]))
    });
    const get = vi.spyOn(chrome.storage.local, "get");
    const requested = () => get.mock.calls.flatMap(([arg]) => Array.isArray(arg) ? arg : [arg]).filter(arg => keys.includes(arg));
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const { container } = render(<AgentPanel />);
    try {
      const buttons = await screen.findAllByRole("button", { name: "播放音频" });
      expect(screen.getByText("voice-0.webm · 0:03")).toBeInTheDocument();
      const controls = screen.getAllByRole("group", { name: "音频播放器" })[0];
      await waitFor(() => expect(buttons[0]).toBeEnabled());
      expect(container.querySelectorAll(".chat-user-audio audio")[0]).toHaveAttribute("src", urls[0]);
      expect(container.querySelectorAll(".chat-user-audio audio")[1]).toHaveAttribute("src", urls[1]);
      expect(requested()).toEqual(keys);
      fireEvent.click(buttons[0]);
      expect(play).toHaveBeenCalledTimes(1);
      expect(screen.getAllByRole("group", { name: "音频播放器" })[0]).toBe(controls);
      expect(requested()).toEqual(keys);
      const input = container.querySelector("textarea");
      fireEvent.change(input, { target: { value: "请总结刚才两段录音" } });
      fireEvent.click(screen.getByRole("button", { name: "发送" }));
      await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
      const request = buildResponsesRequestInput(mocks.streamChat.mock.calls[0][1], { supportsAudioInput: true });
      expect(request.input.flatMap(message => message.content || []).filter(block => block.type === "input_audio"))
        .toEqual(urls.map(audio_url => ({ type: "input_audio", audio_url })));
      expect(JSON.stringify(request)).not.toMatch(/audioDataRef|session_audio|aud_a01|aud_b02/);
      expect(requested()).toEqual(keys);
    } finally {
      get.mockRestore();
      play.mockRestore();
    }
  });

  it("shows the complete recording player and duration on release without sending audio", async () => {
    const stop = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, {
      permissions: { value: { query: async () => ({ state: "granted" }) } },
      mediaDevices: { value: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } }
    }));
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported(mime) { return mime.startsWith("audio/webm"); }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable({ data: new Blob(["recorded audio"], { type: "audio/webm" }) });
          this.onstop();
        });
      }
    });
    const { container } = render(<AgentPanel />);
    await screen.findByText("旧消息");
    const button = await screen.findByRole("button", { name: "按住录音" });
    let now = 500;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    try {
      await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 1 }));
      expect(button).toHaveClass("is-recording");
      expect(container.querySelector(".chat-input-audio-item audio")).toBeNull();
      now += 2400;
      await act(async () => fireEvent.pointerUp(button, { pointerId: 1 }));
      await screen.findByText(/recording-\d+\.webm · 0:02/);
      const controls = screen.getByRole("group", { name: "音频播放器" });
      expect(screen.getByRole("slider", { name: "播放进度" })).toHaveAttribute("max", "2.4");
      expect(container.querySelector(".chat-input-audio-item audio"))
        .toHaveAttribute("src", "data:audio/webm;base64,cmVjb3JkZWQgYXVkaW8=");
      expect(play).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "播放音频" }));
      expect(play).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("group", { name: "音频播放器" })).toBe(controls);
    } finally {
      clock.mockRestore();
      play.mockRestore();
    }
    expect(stop).toHaveBeenCalled();
    expect(mocks.streamChat).not.toHaveBeenCalled();
  });

});
