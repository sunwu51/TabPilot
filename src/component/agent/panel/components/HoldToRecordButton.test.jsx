import { act, fireEvent, render, screen } from "@testing-library/react";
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
  beforeEach(() => {
    vi.stubGlobal("MediaRecorder", Recorder);
    getUserMedia = vi.fn();
    stopTrack = vi.fn();
    mediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  });

  afterEach(() => {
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
    expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ name: expect.stringMatching(/\.webm$/) }));
    expect(stopTrack).toHaveBeenCalled();
  });

  it("does not keep recording if permission resolves after release", async () => {
    let grant;
    getUserMedia.mockReturnValue(new Promise(resolve => { grant = resolve; }));
    const onFile = vi.fn();
    render(<HoldToRecordButton onFile={onFile} />);
    const button = screen.getByRole("button");
    fireEvent.keyDown(button, { key: " " });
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
