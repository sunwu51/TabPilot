import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWebIdeStatus, createStatusPublisher, readWebIdeStatus, writeWebIdeStatus } from "./webIdeStatus";


function installSessionStorage() {
  const data = {};
  globalThis.chrome.storage.session = {
    get: async key => (key in data ? { [key]: data[key] } : {}),
    set: async items => Object.assign(data, items),
    remove: async key => { delete data[key]; }
  };
}

describe("WebIDE status channel", () => {
  beforeEach(() => {
    installSessionStorage();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("round-trips the state and keeps only the log tail", async () => {
    await writeWebIdeStatus("ide_1", { status: "running", message: "ok", port: 5300, url: "secret", log: "x".repeat(20000) });
    const status = await readWebIdeStatus("ide_1");
    expect(status).toMatchObject({ status: "running", message: "ok", port: 5300 });
    expect(status.log).toHaveLength(8000);
    expect(status.url).toBeUndefined();
    await clearWebIdeStatus("ide_1");
    expect(await readWebIdeStatus("ide_1")).toBeNull();
  });

  it("publishes the latest state at most once per interval", () => {
    const write = vi.fn();
    const publisher = createStatusPublisher("ide_1", { write, intervalMs: 500 });
    publisher.publish({ status: "starting", log: "a" });
    publisher.publish({ status: "starting", log: "ab" });
    publisher.publish({ status: "running", log: "abc" });
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("ide_1", { status: "running", log: "abc" });
  });
});
