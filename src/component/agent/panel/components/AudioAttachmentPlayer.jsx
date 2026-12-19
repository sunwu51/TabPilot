/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from "react";
import { isSupportedAudioDataUrl } from "../../../../api/llm/core/audioInput";
import { tr } from "../../../../i18n";

function formatTime(seconds, round = Math.floor) {
  if (!Number.isFinite(seconds)) return "–:––";
  const value = Math.max(0, round(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

export default function AudioAttachmentPlayer({ block }) {
  const player = useRef(null);
  const [elapsed, setElapsed] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(false);
  const src = isSupportedAudioDataUrl(block.dataUrl) ? block.dataUrl : undefined;
  const estimated = Number.isFinite(block.durationMs) && block.durationMs > 0 ? block.durationMs / 1000 : null;
  const duration = mediaDuration ?? estimated ?? NaN;
  const label = block.fileName || tr("音频附件", "Audio attachment");

  useEffect(() => {
    setElapsed(0);
    setMediaDuration(null);
    setPlaying(false);
    setError(false);
  }, [src]);

  function updateDuration(event) {
    const value = event.currentTarget.duration;
    if (Number.isFinite(value) && value > 0) setMediaDuration(value);
  }

  async function togglePlayback() {
    const audio = player.current;
    if (!src || !audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    setError(false);
    try {
      await audio.play();
    } catch (err) {
      if (err.name !== "AbortError") setError(true);
    }
  }

  function seek(event) {
    const audio = player.current;
    if (!src || !audio || audio.readyState === 0) return;
    const value = Number(event.currentTarget.value);
    audio.currentTime = value;
    setElapsed(value);
  }

  return <div className="chat-user-audio">
    <span title={label}>{label}{Number.isFinite(duration) ? ` · ${formatTime(duration, s => Math.max(1, Math.round(s)))}` : ""}</span>
    <audio hidden ref={player} preload="metadata" muted={muted} src={src}
      onLoadedMetadata={updateDuration} onDurationChange={updateDuration}
      onTimeUpdate={event => setElapsed(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onError={() => { if (src) setError(true); }} />
    <div className="chat-audio-controls" role="group" aria-label={tr("音频播放器", "Audio player")}>
      <button type="button" onClick={togglePlayback} disabled={!src}
        aria-label={playing ? tr("暂停音频", "Pause audio") : tr("播放音频", "Play audio")}>
        <span aria-hidden="true">{playing ? "❚❚" : "▶"}</span>
      </button>
      <input type="range" min="0" max={Number.isFinite(duration) ? duration : 1} step="any"
        value={Math.min(elapsed, Number.isFinite(duration) ? duration : 1)}
        disabled={!src || !Number.isFinite(duration)} onChange={seek} aria-label={tr("播放进度", "Playback progress")} />
      <span className="chat-audio-time">{formatTime(elapsed)} / {formatTime(duration, s => Math.max(1, Math.round(s)))}</span>
      <button type="button" onClick={() => setMuted(value => !value)} disabled={!src}
        aria-label={muted ? tr("取消静音", "Unmute") : tr("静音", "Mute")} aria-pressed={muted}>
        <span aria-hidden="true">{muted ? "🔇" : "🔊"}</span>
      </button>
    </div>
    {error && <span role="alert">{tr("无法播放音频", "Could not play audio")}</span>}
  </div>;
}
