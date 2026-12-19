import { blobToDataUrl } from "../messages/userMessage";
import { getAudioMediaType, MAX_AUDIO_FILE_BYTES } from "../../../../api/llm/core/audioInput";

export async function audioFileToAttachmentItem(file, durationMs) {
  const mediaType = getAudioMediaType(file);
  if (!mediaType) throw new Error("unsupported");
  if (!file.size) throw new Error("empty");
  if (file.size > MAX_AUDIO_FILE_BYTES) throw new Error("too_large");
  const dataUrl = await blobToDataUrl(new Blob([file], { type: mediaType }));
  return {
    id: `att_audio_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    type: "audio",
    fileName: file.name,
    ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
    dataUrl
  };
}
