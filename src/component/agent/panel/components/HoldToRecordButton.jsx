/* eslint-disable react/prop-types */
/* global chrome */
import { useEffect, useRef, useState } from "react";
import { tr } from "../../../../i18n";
import { MicIcon } from "./AgentIcons";
import RecordingWaveform from "./RecordingWaveform";

const MAX_RECORDING_MS = 2 * 60 * 1000;
const recordingFormats = [["audio/webm;codecs=opus", "webm"], ["audio/ogg;codecs=opus", "ogg"], ["audio/mp4", "m4a"]];

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function finish(capture, discard) {
  capture.discard ||= discard;
  clearTimeout(capture.timer);
  if (capture.recorder?.state === "recording") {
    capture.stoppedAt = performance.now();
    capture.recorder.stop();
  }
  stopTracks(capture.stream);
}

export default function HoldToRecordButton({ disabled, onFile }) {
  const active = useRef(null);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    return () => {
      if (active.current) finish(active.current, true);
      active.current = null;
    };
  }, []);

  async function openPermissionPage() {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") });
    } catch {
      setError("permissionPage");
    }
  }

  function end(input, discard = false) {
    const capture = active.current;
    if (!capture || capture.input !== input) return;
    if (!capture.recorder) {
      // Releasing before permission is resolved must never start recording later.
      active.current = null;
      setStatus("idle");
      return;
    }
    if (capture.recorder.state !== "recording") return;
    setStatus("finishing");
    finish(capture, discard);
  }

  async function begin(input) {
    if (disabled || active.current) return;
    setError("");
    const Recorder = globalThis.MediaRecorder;
    const format = recordingFormats.find(([mime]) => Recorder?.isTypeSupported?.(mime));
    if (!navigator.mediaDevices?.getUserMedia || !format) {
      setError("unsupported");
      return;
    }
    const capture = { input, recorder: null, stream: null, discard: false };
    active.current = capture;
    setStatus("requesting");
    try {
      // A Chrome side panel cannot show the initial permission prompt.
      const permission = await navigator.permissions?.query({ name: "microphone" }).catch(() => null);
      if (active.current !== capture) return;
      if (permission?.state === "prompt") {
        active.current = null;
        setStatus("idle");
        setError("permission");
        void openPermissionPage();
        return;
      }
      if (permission?.state === "denied") {
        active.current = null;
        setStatus("idle");
        setError("blocked");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (active.current !== capture) {
        stopTracks(stream);
        return;
      }
      capture.stream = stream;
      const [mimeType, ext] = format;
      const recorder = new Recorder(stream, { mimeType, audioBitsPerSecond: 64000 });
      capture.recorder = recorder;
      const chunks = [];
      recorder.ondataavailable = event => {
        if (event.data?.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (active.current !== capture) return;
        active.current = null;
        finish(capture, true);
        setStatus("idle");
        setError("device");
      };
      recorder.onstop = () => {
        clearTimeout(capture.timer);
        stopTracks(stream);
        if (active.current !== capture) return;
        active.current = null;
        setStatus("idle");
        if (capture.discard) return;
        if (!chunks.length) {
          setError("empty");
          return;
        }
        onFile(new File(chunks, `recording-${Date.now()}.${ext}`, { type: mimeType }),
          Math.max(1, Math.round(capture.stoppedAt - capture.startedAt || 1)));
      };
      capture.startedAt = performance.now();
      recorder.start();
      setStatus("recording");
      capture.timer = setTimeout(() => end(input), MAX_RECORDING_MS);
    } catch (err) {
      if (active.current !== capture) return;
      active.current = null;
      finish(capture, true);
      setStatus("idle");
      if (err.name === "NotAllowedError") {
        setError("permission");
        void openPermissionPage();
      } else {
        setError("device");
      }
    }
  }

  const label = {
    idle: tr("按住录音", "Hold to record"),
    requesting: tr("正在开启麦克风…", "Opening microphone…"),
    recording: tr("录音中，松开结束", "Recording; release to finish"),
    finishing: tr("正在保存…", "Saving recording…")
  }[status];

  return (
    <div className="chat-audio-record">
      <button
        type="button"
        className={`button button-neutral !text-xs chat-record-button${status === "recording" ? " is-recording" : ""}`}
        aria-label={label}
        title={label}
        disabled={disabled}
        onPointerDown={event => {
          if (event.button !== 0 || active.current) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          void begin(event.pointerId);
        }}
        onPointerUp={event => end(event.pointerId)}
        onPointerCancel={event => end(event.pointerId, true)}
        onLostPointerCapture={event => {
          if (active.current?.recorder?.state !== "inactive") end(event.pointerId, true);
        }}
        onKeyDown={event => {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          if (!event.repeat) void begin(event.key);
        }}
        onKeyUp={event => {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          end(event.key);
        }}
        onBlur={() => {
          if (typeof active.current?.input === "string") end(active.current.input, true);
        }}
      ><MicIcon /></button>
      {status === "recording" && active.current && (
        <RecordingWaveform stream={active.current.stream} startedAt={active.current.startedAt} label={label} />
      )}
      {status !== "recording" && (status !== "idle" || error) && (
        <span role="status" className="chat-audio-status">{status !== "idle" ? label : {
          permission: tr("首次使用，请在新标签页授权，再回来按住录音。", "Allow microphone access in the new tab, then return and hold to record."),
          blocked: tr("麦克风已被阻止，请在 Chrome 中解除 TabPilot 的麦克风限制。", "Microphone blocked. Allow TabPilot to use the microphone in Chrome settings."),
          permissionPage: tr("无法打开授权页，请再次按住录音按钮重试。", "Could not open the permission page. Hold the record button again to retry."),
          unsupported: tr("当前浏览器不支持录音，可上传音频文件。", "Recording is unavailable. You can upload an audio file."),
          device: tr("无法录音，请检查麦克风。", "Could not record. Check your microphone."),
          empty: tr("没录到音频，请再按住一会儿。", "No audio captured. Try holding a little longer.")
        }[error]}</span>
      )}
    </div>
  );
}
