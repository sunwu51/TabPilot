import { describe, expect, it } from "vitest";
import { compactSessionMessages, hydrateSessionMessages } from "../../../../api/agent/sessions";
import { API_TYPES } from "../../../../api/llm";
import { getAudioMediaType, MAX_AUDIO_FILE_BYTES, supportsNativeAudioInput } from "../../../../api/llm/core/audioInput";
import { buildResponsesRequestInput } from "../../../../api/llm/providers/openai-responses";
import { buildApiMessages } from "./buildApiMessages";
import { audioFileToAttachmentItem } from "../input/audioAttachment";
import { buildUserMessageContent } from "../messages/userMessage";
import { formatUserContentForMarkdown } from "../export/sessionExport";

const audioUrl = "data:audio/webm;base64,AAAA";
const content = buildUserMessageContent("", [], [], [], [{ fileName: "voice.webm", dataUrl: audioUrl }]);

describe("native audio attachments", () => {
  it("enables model names containing GPT-6.3 Astra only on the Responses protocol", () => {
    const model = "gpt-6.3-astra";
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_RESPONSES, model })).toBe(true);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_RESPONSES, model: model + "-2026-12-11" })).toBe(true);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_RESPONSES, model: "gpt-6.2-astra" })).toBe(false);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_RESPONSES, model: "openai/" + model })).toBe(true);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_RESPONSES, model: "proxy/GPT-6.3-ASTRA:fast" })).toBe(true);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_CHAT_COMPLETIONS, model: "openai/" + model })).toBe(false);
    expect(supportsNativeAudioInput({ apiType: API_TYPES.OPENAI_SUBSCRIPTION, model })).toBe(false);
  });

  it("sends an audio-only message through both Responses normalization passes", () => {
    const messages = buildApiMessages(API_TYPES.OPENAI_RESPONSES, [{ role: "user", content }], { supportsAudioInput: true });
    expect(buildResponsesRequestInput(messages, { supportsAudioInput: true }).input).toEqual([{
      type: "message", role: "user", content: [{ type: "input_audio", audio_url: audioUrl }]
    }]);
    expect(buildResponsesRequestInput(messages).input[0].content).not.toContainEqual(expect.objectContaining({ type: "input_audio" }));
  });

  it("keeps audio bytes out of unsupported providers and Markdown shares", () => {
    for (const type of [API_TYPES.ANTHROPIC, API_TYPES.OPENAI_CHAT_COMPLETIONS, API_TYPES.OPENAI_RESPONSES]) {
      const json = JSON.stringify(buildApiMessages(type, [{ role: "user", content }]));
      expect(json).toContain("voice.webm");
      expect(json).not.toContain(audioUrl);
    }
    const markdown = formatUserContentForMarkdown(content);
    expect(markdown).toContain("voice.webm");
    expect(markdown).not.toContain(audioUrl);
  });

  it("keeps a recording playable across session storage without creating an image reference", () => {
    const messages = [{ role: "user", content }];
    const compact = compactSessionMessages(messages);
    expect(compact.imageStore).toBeUndefined();
    expect(hydrateSessionMessages(compact.messages, compact.imageStore)).toEqual(messages);
  });

  it("normalizes the browser MIME, recognizes extension-only files and checks size", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "voice.webm", { type: "audio/webm;codecs=opus" });
    await expect(audioFileToAttachmentItem(file)).resolves.toMatchObject({
      type: "audio", fileName: "voice.webm", dataUrl: "data:audio/webm;base64,AQID"
    });
    expect(getAudioMediaType({ name: "voice.M4A", type: "" })).toBe("audio/mp4");
    await expect(audioFileToAttachmentItem({ name: "voice.wav", size: MAX_AUDIO_FILE_BYTES + 1 })).rejects.toThrow("too_large");
    await expect(audioFileToAttachmentItem(new File([], "voice.aac"))).rejects.toThrow("unsupported");
  });
});
