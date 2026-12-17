import { API_TYPES, normalizeApiType } from "./config";

export const MAX_AUDIO_FILE_MIB = 10;
export const MAX_AUDIO_FILE_BYTES = MAX_AUDIO_FILE_MIB * 1024 * 1024;
const formats = {
  wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4",
  webm: "audio/webm", ogg: "audio/ogg", oga: "audio/ogg"
};
const knownTypes = new Set(Object.values(formats));
const aliases = { "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/mp3": "audio/mpeg", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4" };

export const AUDIO_ACCEPT = Object.keys(formats).map(ext => "." + ext).join(",") + "," + [...knownTypes].join(",");

export function supportsNativeAudioInput(config = {}) {
  return normalizeApiType(config.apiType) === API_TYPES.OPENAI_RESPONSES
    && /^gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/i.test(String(config.model || "").trim());
}

export function getAudioMediaType(file) {
  const declared = String(file?.type || "").toLowerCase().split(";")[0].trim();
  const type = aliases[declared] || declared;
  if (knownTypes.has(type)) return type;
  const ext = String(file?.name || "").toLowerCase().split(".").pop();
  return Object.hasOwn(formats, ext) ? formats[ext] : "";
}

export function isSupportedAudioDataUrl(url) {
  return typeof url === "string"
    && /^data:audio\/(wav|mpeg|mp4|webm|ogg);base64,/.test(url)
    && url.length > url.indexOf(",") + 1
    && url.length <= Math.ceil(MAX_AUDIO_FILE_BYTES / 3) * 4 + 64;
}

export function userMessageHasAudio(message) {
  return Array.isArray(message?.content) && message.content.some(block => block?.type === "audio");
}

export function audioUnavailableText(fileName) {
  const name = String(fileName || "audio").replace(/[\r\n]/g, " ");
  return `[Earlier audio attachment unavailable on this model: ${name}]`;
}
