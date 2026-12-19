import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HoldToRecordButton from "./HoldToRecordButton";

class Recorder {
  static isTypeSupported(type) { return type.startsWith("audio/webm"); }

  start() { this.state = "recording"; }

  stop() {
    this.state = "inactive";
    queueMicrotask(() => {
      this.ondataavailable({ data: new Blob(["audio"], { type: "audio/webm" }) });
      this.onstop();
    });
  }
}

describe("hold to record", () => {
  let getUserMedia;
  let stopTrack;
  let mediaDevices;
  let permissions;
  let queryPermission;
  let openTab;
  beforeEach(() => {
    vi.stubGlobal("MediaRecorder", Recorder);
    getUserMedia = vi.fn();
    stopTrack = vi.fn();
    mediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    permissions = Object.getOwnPropertyDescriptor(navigator, "permissions");
    queryPermission = vi.fn().mockResolvedValue({ state: "granted" });
    Object.defineProperty(navigator, "permissions", { configurable: true, value: { query: queryPermission } });
    openTab = vi.fn().mockResolvedValue({});
    vi.stubGlobal("chrome", { tabs: { create: openTab }, runtime: { getURL: page => `chrome-extension://test/${page}` } });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  });

  afterEach(() => {
    cleanup();
    if (permissions) Object.defineProperty(navigator, "permissions", permissions);
    else delete navigator.permissions;
    if (mediaDevices) Object.defineProperty(navigator, "mediaDevices", mediaDevices);
    else delete navigator.mediaDevices;
    vi.unstubAllGlobals();
  });

  function stream() { return { getTracks: () => [{ stop: stopTrack }] }; }

  it("starts on hold, stages a WebM on release and releases the mic", async () => {
    getUserMedia.mockResolvedValue(stream());
    const onFile = vi.fn();
    render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    await act(async () => fireEvent.keyDown(button, { key: " " }));
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(onFile).not.toHaveBeenCalled();
    await act(async () => fireEvent.keyUp(button, { key: " " }));
    expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ name: expect.stringMatching(/\.webm$/) }), expect.any(Number));
    expect(stopTrack).toHaveBeenCalled();
  });


  it("meters the same capture stream and stops the live meter on release", async () => {
    const captured = stream();
    getUserMedia.mockResolvedValue(captured);
    let sample = 0;
    const analyser = { fftSize: 0, getFloatTimeDomainData: vi.fn(values => values.fill(sample)) };
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const createMediaStreamSource = vi.fn(() => source);
    const close = vi.fn().mockResolvedValue();
    vi.stubGlobal("AudioContext", class {
      state = "running";
      createAnalyser() { return analyser; }
      createMediaStreamSource = createMediaStreamSource;
      close = close;
    });
    const onFile = vi.fn();
    const { container } = render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    vi.useFakeTimers();
    try {
      await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 1 }));
      expect(createMediaStreamSource).toHaveBeenCalledWith(captured);
      expect(source.connect).toHaveBeenCalledWith(analyser);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      const lastBar = () => container.querySelector(".chat-recording-bars span:last-child");
      act(() => vi.advanceTimersByTime(55));
      expect(lastBar()).toHaveStyle({ height: "3px" });
      sample = 0.2;
      act(() => vi.advanceTimersByTime(1100));
      expect(parseInt(lastBar().style.height)).toBeGreaterThan(3);
      expect(container.querySelector(".chat-recording-time")).toHaveTextContent("0:01");
      await act(async () => fireEvent.pointerUp(button, { pointerId: 1 }));
      expect(lastBar()).toBeNull();
      expect(onFile).toHaveBeenCalledTimes(1);
      expect(source.disconnect).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      const calls = analyser.getFloatTimeDomainData.mock.calls.length;
      act(() => vi.advanceTimersByTime(110));
      expect(analyser.getFloatTimeDomainData).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the toolbar style and captures a mouse hold without changing button size or label content", async () => {
    getUserMedia.mockResolvedValue(stream());
    const onFile = vi.fn();
    render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    expect(button).toHaveClass("button", "button-neutral");
    expect(button.querySelector("svg")).not.toBeNull();
    button.setPointerCapture = vi.fn();
    await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 1 }));
    expect(button.setPointerCapture).toHaveBeenCalledWith(1);
    expect(button).toHaveClass("is-recording");
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => {
      fireEvent.pointerUp(button, { pointerId: 1 });
      fireEvent.lostPointerCapture(button, { pointerId: 1 });
    });
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(button).not.toHaveClass("is-recording");
  });

  it("opens the first-use permission page instead of recording in the side panel", async () => {
    queryPermission.mockResolvedValueOnce({ state: "prompt" });
    getUserMedia.mockResolvedValue(stream());
    const onFile = vi.fn();
    render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 1 }));
    expect(openTab).toHaveBeenCalledWith({ url: "chrome-extension://test/microphone.html" });
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { pointerId: 1 });
    expect(onFile).not.toHaveBeenCalled();
    await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 2 }));
    await act(async () => fireEvent.pointerUp(button, { pointerId: 2 }));
    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it("explains blocked permission without opening a new tab on each press", async () => {
    queryPermission.mockResolvedValue({ state: "denied" });
    render(<HoldToRecordButton onFile={vi.fn()} />);
    const button = screen.getByRole("button");
    await act(async () => fireEvent.pointerDown(button, { button: 0, pointerId: 1 }));
    expect(openTab).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/已被阻止|Microphone blocked/);
  });

  it("does not keep recording if permission resolves after release", async () => {
    let grant;
    getUserMedia.mockReturnValue(new Promise(resolve => { grant = resolve; }));
    const onFile = vi.fn();
    render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    await act(async () => fireEvent.keyDown(button, { key: " " }));
    fireEvent.keyUp(button, { key: " " });
    await act(async () => grant(stream()));
    expect(onFile).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
  });

  it("does not attach a recording after unmount", async () => {
    getUserMedia.mockResolvedValue(stream());
    const onFile = vi.fn();
    const { unmount } = render(<HoldToRecordButton onFile={onFile} />);
    await act(async () => fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" }));
    await act(async () => unmount());
    expect(onFile).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
  });
});
