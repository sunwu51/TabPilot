/* global chrome */
import { isSupportedAudioDataUrl } from "../llm/core/audioInput";

const refsByBlock = new WeakMap();
const isAudioRef = ref => typeof ref === "string" && /^aud_[0-9a-f-]+$/.test(ref);
// Accept the first dev build's flat reference until its sessions are upgraded.
export function getSessionAudioRef(block) {
  const ref = block?.source?.type === "session_audio" ? block.source.ref : block?.audioDataRef;
  return isAudioRef(ref) ? ref : "";
}

export const getSessionAudioKey = (id, ref) => `session_audio_${id}:${ref}`;

function mapAudio(messages, mapBlock) {
  if (!Array.isArray(messages)) return messages;
  let changed = false;
  const result = messages.map(message => {
    if (!Array.isArray(message?.content)) return message;
    const content = message.content.map(block => block?.type === "audio" ? mapBlock(block) : block);
    if (content.every((block, index) => block === message.content[index])) return message;
    changed = true;
    return { ...message, content };
  });
  return changed ? result : messages;
}

export function splitSessionAudio(id, messages, writes, existingKeys = []) {
  const existing = new Set(existingKeys);
  return mapAudio(messages, block => {
    const hasData = isSupportedAudioDataUrl(block.dataUrl);
    const existingRef = getSessionAudioRef(block);
    if (!hasData && (!existingRef || block.source?.type === "session_audio")) return block;
    const ref = existingRef || refsByBlock.get(block) || `aud_${globalThis.crypto.randomUUID()}`;
    refsByBlock.set(block, ref);
    const { dataUrl, mediaType, ...metadata } = block;
    delete metadata.audioDataRef;
    const key = getSessionAudioKey(id, ref);
    if (hasData && !existing.has(key)) writes[key] = dataUrl;
    const media_type = hasData ? dataUrl.slice(5, dataUrl.indexOf(";")) : mediaType;
    return {
      ...metadata,
      source: { type: "session_audio", ref, ...(media_type ? { media_type } : {}) }
    };
  });
}

export function collectSessionAudioKeys(id, messages, queuedMessages) {
  const keys = new Set();
  for (const batch of [messages, queuedMessages]) mapAudio(batch, block => {
    const ref = getSessionAudioRef(block);
    if (ref) keys.add(getSessionAudioKey(id, ref));
    return block;
  });
  return [...keys];
}

export function needsSessionAudioMigration(messages) {
  return Array.isArray(messages) && messages.some(message =>
    Array.isArray(message?.content) && message.content.some(block =>
      block?.type === "audio" && (isSupportedAudioDataUrl(block.dataUrl)
        || (block.source?.type !== "session_audio" && isAudioRef(block.audioDataRef)))));
}

// The history UI can apply stored bytes to the current message list after the
// asynchronous read, without replacing messages that arrived in the meantime.
export async function hydrateSessionAudio(id, messages, apply = transform => transform(messages)) {
  const keys = new Set();
  mapAudio(messages, block => {
    const ref = getSessionAudioRef(block);
    if (!isSupportedAudioDataUrl(block.dataUrl) && ref) {
      keys.add(getSessionAudioKey(id, ref));
    }
    return block;
  });
  if (!id || !keys.size) return messages;
  const stored = await chrome.storage.local.get([...keys]);
  return apply(current => mapAudio(current, block => {
    const ref = getSessionAudioRef(block);
    if (!ref || isSupportedAudioDataUrl(block.dataUrl)) return block;
    const dataUrl = stored[getSessionAudioKey(id, ref)];
    return isSupportedAudioDataUrl(dataUrl) ? { ...block, dataUrl } : block;
  }));
}
