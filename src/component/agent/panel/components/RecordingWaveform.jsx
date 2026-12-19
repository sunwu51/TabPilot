/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import { tr } from "../../../../i18n";

const BAR_COUNT = 18;
const SAMPLE_INTERVAL_MS = 55;
const quiet = Array(BAR_COUNT).fill(0);

function getLevel(samples) {
  let squares = 0;
  for (const sample of samples) squares += sample * sample;
  const rms = Math.sqrt(squares / samples.length);
  return Math.min(1, Math.sqrt(Math.max(0, rms - 0.007) * 4));
}

function formatElapsed(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function RecordingWaveform({ stream, startedAt, label }) {
  const [bars, setBars] = useState(quiet);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    let audioContext;
    let source;
    let analyser;
    let samples;
    try {
      const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AudioContext) {
        audioContext = new AudioContext();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        source = audioContext.createMediaStreamSource(stream);
        // Never connect to the destination: the microphone is not played back.
        source.connect(analyser);
        samples = new Float32Array(analyser.fftSize);
        if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
      }
    } catch {
      // Metering is optional. The MediaRecorder still owns and records the stream.
      samples = null;
    }

    const timer = setInterval(() => {
      setSeconds(Math.max(0, Math.floor((performance.now() - startedAt) / 1000)));
      if (!samples || audioContext.state !== "running") return;
      analyser.getFloatTimeDomainData(samples);
      const level = getLevel(samples);
      setBars(previous => [...previous.slice(1), level]);
    }, SAMPLE_INTERVAL_MS);

    return () => {
      clearInterval(timer);
      source?.disconnect();
      if (audioContext && audioContext.state !== "closed") void audioContext.close().catch(() => {});
    };
  }, [stream, startedAt]);

  return (
    <div className="chat-audio-status chat-recording-waveform">
      <div className="chat-recording-waveform-heading">
        <span className="chat-recording-dot" aria-hidden="true" />
        <span role="status" title={label}>{tr("录音中", "Recording")}</span>
        <span className="chat-recording-time" aria-label={tr("录音时长", "Recording duration")}>{formatElapsed(seconds)}</span>
      </div>
      <div className="chat-recording-bars" aria-hidden="true">{bars.map((level, index) => (
        <span key={index} style={{ height: `${Math.round(3 + 23 * level)}px` }} />
      ))}</div>
    </div>
  );
}
