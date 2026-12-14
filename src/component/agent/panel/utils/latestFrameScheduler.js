function defaultScheduleFrame(callback) {
  if (typeof requestAnimationFrame === "function") {
    const handle = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(handle);
  }
  const handle = setTimeout(callback, 16);
  return () => clearTimeout(handle);
}

/**
 * Coalesce high-frequency pushes so that at most one (the latest) value is applied per frame.
 *
 * Streaming tool args fire a callback on every delta. Calling setState each time can queue
 * hundreds of updates before React gets to render, each holding a full copy of a large
 * string (#97). Only the last pushed value is kept and handed to `apply` on the next frame;
 * intermediate values are dropped.
 */
export function createLatestFrameScheduler(apply, scheduleFrame = defaultScheduleFrame) {
  let pending = null;
  let hasPending = false;
  let cancelFrame = null;

  const flush = () => {
    cancelFrame = null;
    if (!hasPending) return;
    const value = pending;
    pending = null;
    hasPending = false;
    apply(value);
  };

  return {
    push(value) {
      pending = value;
      hasPending = true;
      if (!cancelFrame) cancelFrame = scheduleFrame(flush);
    },
    cancel() {
      pending = null;
      hasPending = false;
      if (cancelFrame) {
        cancelFrame();
        cancelFrame = null;
      }
    }
  };
}
