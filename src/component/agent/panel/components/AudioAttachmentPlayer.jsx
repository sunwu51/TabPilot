import { useEffect, useRef, useState } from "react";
import { getSessionAudioRef, readSessionAudio } from "../../../../api/agent/sessionAudio";
import { isSupportedAudioDataUrl } from "../../../../api/llm/core/audioInput";
import { tr } from "../../../../i18n";

/* eslint-disable react/prop-types */
export default function AudioAttachmentPlayer({ block, sessionId }) {
  const [loaded, setLoaded] = useState(null);
  const [status, setStatus] = useState("");
  const player = useRef(null);
  const inline = isSupportedAudioDataUrl(block.dataUrl) ? block.dataUrl : "";
  const audioRef = getSessionAudioRef(block);
  const src = loaded?.sessionId === sessionId && loaded?.ref === audioRef && loaded?.inline === inline
    ? loaded.url
    : "";
  const seconds = Number.isFinite(block.durationMs) && block.durationMs > 0 ? Math.max(1, Math.round(block.durationMs / 1000)) : null;

  useEffect(() => {
    if (src && player.current) player.current.play()?.catch(() => {});
  }, [src]);

  async function loadAndPlay() {
    setStatus("loading");
    try {
      const url = inline || await readSessionAudio(sessionId, block);
      if (!url) throw new Error("Missing audio attachment");
      setLoaded({ sessionId, ref: audioRef, inline, url });
      setStatus("");
    } catch {
      setStatus("error");
    }
  }

  return <div className="chat-user-audio">
    <span>{block.fileName || tr("音频附件", "Audio attachment")}{seconds !== null ? ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : ""}</span>
    {src ? <audio ref={player} controls preload="none" src={src} /> : (
      <button type="button" onClick={loadAndPlay} disabled={status === "loading"}>
        {status === "loading" ? tr("正在加载音频", "Loading audio") : tr("播放音频", "Play audio")}
      </button>
    )}
    {status === "error" && <span role="alert">{tr("无法读取音频", "Could not load audio")}</span>}
  </div>;
}
/* eslint-enable react/prop-types */
