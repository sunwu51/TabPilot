import { describe, expect, it, vi } from "vitest";
import { playgroundStorageShim } from "./playgroundStorageShim";
import { applyPlaygroundStorageMessage, buildPlaygroundStorageScript } from "./playgroundStorage";
import { applyPlaygroundStorageChanges, normalizePlaygroundStorageChanges } from "./playgroundStorageEntries";

function createFakeWindow() {
  const postMessage = vi.fn();
  const win = { parent: { postMessage } };
  Object.defineProperty(win, "localStorage", {
    configurable: true,
    enumerable: true,
    get() { throw new Error("SecurityError"); }
  });
  return { win, postMessage };
}

describe("playgroundStorageShim", () => {
  it("replaces localStorage with a seeded Storage-like object", () => {
    const { win, postMessage } = createFakeWindow();
    playgroundStorageShim({ local: [["count", "1"]] }, win);
    const storage = win.localStorage;

    expect(storage.getItem("count")).toBe("1");
    expect(storage.count).toBe("1");
    expect(storage.getItem("missing")).toBeNull();
    expect(storage.missing).toBeUndefined();

    storage.setItem("count", 2);
    storage.name = "pg";
    expect(storage.getItem("count")).toBe("2");
    expect(storage.length).toBe(2);
    expect(storage.key(1)).toBe("name");
    expect(storage.key(5)).toBeNull();
    expect(Object.keys(storage)).toEqual(["count", "name"]);
    expect(JSON.stringify(storage)).toBe('{"count":"2","name":"pg"}');
    expect("name" in storage).toBe(true);
    expect("getItem" in storage).toBe(true);

    delete storage.name;
    expect(storage.getItem("name")).toBeNull();
    storage.clear();
    expect(storage.length).toBe(0);

    expect(postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: "playground-storage", area: "local", op: "set", key: "count", value: "2" },
      { type: "playground-storage", area: "local", op: "set", key: "name", value: "pg" },
      { type: "playground-storage", area: "local", op: "remove", key: "name" },
      { type: "playground-storage", area: "local", op: "clear" }
    ]);
  });

  it("keeps methods ahead of stored keys with the same name", () => {
    const { win } = createFakeWindow();
    playgroundStorageShim({}, win);
    win.localStorage.setItem("getItem", "value");
    expect(typeof win.localStorage.getItem).toBe("function");
    expect(win.localStorage.getItem("getItem")).toBe("value");
  });

  it("does not report unchanged writes and keeps sessionStorage separate", () => {
    const { win, postMessage } = createFakeWindow();
    playgroundStorageShim({ local: [["a", "1"]], session: [["b", "2"]] }, win);
    win.localStorage.setItem("a", "1");
    win.localStorage.removeItem("missing");
    expect(postMessage).not.toHaveBeenCalled();
    expect(win.sessionStorage.getItem("b")).toBe("2");
    expect(win.sessionStorage.getItem("a")).toBeNull();
    win.sessionStorage.setItem("b", "3");
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ area: "session", key: "b", value: "3" }), "*");
  });
});

describe("buildPlaygroundStorageScript", () => {
  it("builds a script that installs the adapter and escapes stored markup", () => {
    const local = new Map([["html", "</script><b>x</b>"]]);
    const tag = buildPlaygroundStorageScript({ local, session: new Map() });
    expect(tag.startsWith("<script>")).toBe(true);
    expect(tag.endsWith("</script>")).toBe(true);
    const body = tag.slice("<script>".length, -"</script>".length);
    expect(body).not.toContain("</script");

    const { win } = createFakeWindow();
    new Function("window", body)(win);
    expect(win.localStorage.getItem("html")).toBe("</script><b>x</b>");
  });
});

describe("applyPlaygroundStorageMessage", () => {
  it("applies set, remove and clear to the matching area", () => {
    const stores = { local: new Map(), session: new Map() };
    expect(applyPlaygroundStorageMessage(stores, { type: "playground-storage", area: "local", op: "set", key: "a", value: "1" })).toBe("local");
    expect(stores.local.get("a")).toBe("1");
    expect(applyPlaygroundStorageMessage(stores, { type: "playground-storage", area: "local", op: "remove", key: "x" })).toBeNull();
    expect(applyPlaygroundStorageMessage(stores, { type: "playground-storage", area: "local", op: "clear" })).toBe("local");
    expect(stores.local.size).toBe(0);
    expect(applyPlaygroundStorageMessage(stores, { type: "other", area: "local", op: "clear" })).toBeNull();
    expect(applyPlaygroundStorageMessage(stores, { type: "playground-storage", area: "cookies", op: "clear" })).toBeNull();
  });
});

describe("applyPlaygroundStorageChanges", () => {
  it("applies batches in order on top of the saved entries", () => {
    const entries = [["a", "1"], ["b", "2"]];
    expect(applyPlaygroundStorageChanges(entries, [
      { changes: [["b", null], ["c", "3"]] },
      { changes: [["a", "updated"]] }
    ])).toEqual([["a", "updated"], ["c", "3"]]);
    expect(applyPlaygroundStorageChanges(entries, [{ clear: true, changes: [["d", "4"]] }])).toEqual([["d", "4"]]);
  });

  it("drops malformed changes", () => {
    expect(normalizePlaygroundStorageChanges({ clear: "yes", changes: [["a", 1], ["b"], ["c", null], ["d", "4"]] }))
      .toEqual({ clear: false, changes: [["c", null], ["d", "4"]] });
  });
});
