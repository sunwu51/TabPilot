import { describe, expect, it, vi } from "vitest";
import { createLatestFrameScheduler } from "./latestFrameScheduler";

function createManualFrames() {
  const callbacks = new Set();
  return {
    schedule(callback) {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    },
    run() {
      const current = [...callbacks];
      callbacks.clear();
      current.forEach(callback => callback());
    },
    get size() {
      return callbacks.size;
    }
  };
}

describe("createLatestFrameScheduler", () => {
  it("coalesces pushes within a frame and applies only the latest value", () => {
    const frames = createManualFrames();
    const apply = vi.fn();
    const scheduler = createLatestFrameScheduler(apply, frames.schedule);

    scheduler.push("a");
    scheduler.push("b");
    scheduler.push("c");
    expect(frames.size).toBe(1);
    expect(apply).not.toHaveBeenCalled();

    frames.run();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith("c");

    scheduler.push("d");
    frames.run();
    expect(apply).toHaveBeenLastCalledWith("d");
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("drops the pending value on cancel", () => {
    const frames = createManualFrames();
    const apply = vi.fn();
    const scheduler = createLatestFrameScheduler(apply, frames.schedule);

    scheduler.push("a");
    scheduler.cancel();
    expect(frames.size).toBe(0);
    frames.run();
    expect(apply).not.toHaveBeenCalled();

    scheduler.push("b");
    frames.run();
    expect(apply).toHaveBeenCalledWith("b");
  });
});
