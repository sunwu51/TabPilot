/* global chrome */
import { isSupportedAudioDataUrl } from "../llm/core/audioInput";

const refsByBlock = new WeakMap();
const isAudioRef = ref => typeof ref === "string" && /^aud_[0-9a-f-]+$/.test(ref);
export const getSessionAudioKey = (id, ref) => `session_audio_${id}:${ref}`;

function mapAudio(messages, mapBlock) {
  if (!Array.isArray(messages)) return messages;
  return messages.map(message => Array.isArray(message?.content) && message.content.some(block => block?.type === "audio")
    ? { ...message, content: message.content.map(block => block?.type === "audio" ? mapBlock(block) : block) }
    : message);
}

export function splitSessionAudio(id, messages, writes, existingKeys = []) {
  const existing = new Set(existingKeys);
  return mapAudio(messages, block => {
    if (!isSupportedAudioDataUrl(block.dataUrl)) return block;
    const ref = (isAudioRef(block.audioDataRef) && block.audioDataRef)
      || refsByBlock.get(block) || `aud_${globalThis.crypto.randomUUID()}`;
    refsByBlock.set(block, ref);
    const { dataUrl, ...metadata } = block;
    const key = getSessionAudioKey(id, ref);
    if (!existing.has(key)) writes[key] = dataUrl;
    return { ...metadata, audioDataRef: ref, mediaType: dataUrl.slice(5, dataUrl.indexOf(";")) };
  });
}

export function collectSessionAudioKeys(id, messages, queuedMessages) {
  const keys = new Set();
  for (const batch of [messages, queuedMessages]) mapAudio(batch, block => {
    if (isAudioRef(block.audioDataRef)) keys.add(getSessionAudioKey(id, block.audioDataRef));
    return block;
  });
  return [...keys];
}

export function hasInlineSessionAudio(messages) {
  return Array.isArray(messages) && messages.some(message =>
    Array.isArray(message?.content) && message.content.some(block =>
      block?.type === "audio" && isSupportedAudioDataUrl(block.dataUrl)));
}

export async function readSessionAudio(id, block) {
  if (isSupportedAudioDataUrl(block?.dataUrl)) return block.dataUrl;
  if (!id || !isAudioRef(block?.audioDataRef)) return "";
  const key = getSessionAudioKey(id, block.audioDataRef);
  const stored = (await chrome.storage.local.get(key))[key];
  return isSupportedAudioDataUrl(stored) ? stored : "";
}

export async function hydrateSessionAudio(id, messages) {
  const keys = new Set();
  mapAudio(messages, block => {
    if (!isSupportedAudioDataUrl(block.dataUrl) && isAudioRef(block.audioDataRef)) {
      keys.add(getSessionAudioKey(id, block.audioDataRef));
    }
    return block;
  });
  if (!id || !keys.size) return messages;
  const stored = await chrome.storage.local.get([...keys]);
  return mapAudio(messages, block => {
    if (!isAudioRef(block.audioDataRef) || isSupportedAudioDataUrl(block.dataUrl)) return block;
    const dataUrl = stored[getSessionAudioKey(id, block.audioDataRef)];
    return isSupportedAudioDataUrl(dataUrl) ? { ...block, dataUrl } : block;
  });
}
