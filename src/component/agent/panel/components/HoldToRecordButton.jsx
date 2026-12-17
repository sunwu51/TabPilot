/* eslint-disable react/prop-types */
/* global chrome */
import { useEffect, useRef, useState } from "react";
import { tr } from "../../../../i18n";

const MAX_RECORDING_MS = 2 * 60 * 1000;
const recordingFormats = [["audio/webm;codecs=opus", "webm"], ["audio/ogg;codecs=opus", "ogg"], ["audio/mp4", "m4a"]];

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function finish(capture, discard) {
  capture.discard ||= discard;
  clearTimeout(capture.timer);
  if (capture.recorder?.state === "recording") capture.recorder.stop();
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
        onFile(new File(chunks, `recording-${Date.now()}.${ext}`, { type: mimeType }));
      };
      recorder.start();
      setStatus("recording");
      capture.timer = setTimeout(() => end(input), MAX_RECORDING_MS);
    } catch (err) {
      if (active.current !== capture) return;
      active.current = null;
      finish(capture, true);
      setStatus("idle");
      setError(err.name === "NotAllowedError" ? "permission" : "device");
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
        className={`chat-record-button${status === "recording" ? " is-recording" : ""}`}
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
      >{label}</button>
      {error === "permission" ? (
        <button type="button" className="chat-record-button"
          onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") })}>
          {tr("授权麦克风", "Allow microphone")}
        </button>
      ) : error && (
        <span role="status" className="chat-audio-error">{{
          unsupported: tr("当前浏览器不支持录音，可上传音频文件。", "Recording is unavailable. You can upload an audio file."),
          device: tr("无法录音，请检查麦克风。", "Could not record. Check your microphone."),
          empty: tr("没录到音频，请再按住一会儿。", "No audio captured. Try holding a little longer.")
        }[error]}</span>
      )}
    </div>
  );
}
